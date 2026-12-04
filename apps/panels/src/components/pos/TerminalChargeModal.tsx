'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CreditCard, Loader2, XCircle } from 'lucide-react';
import { cancelTerminalCharge, getTerminalCharge, startTerminalCharge } from '../../services/api';
import type { TerminalCardMethod } from './PaymentMethodPicker';

const POLL_MS = 2500;
const WAIT_LIMIT_MS = 3 * 60_000;

interface Props {
    amount: number;
    method: TerminalCardMethod;
    reference: string;
    draft?: Record<string, unknown>;
    onPaid: (key: string) => void | Promise<void>;
    onClose: () => void;
}

type Phase = 'sending' | 'waiting' | 'saving' | 'paid' | 'save_error' | 'failed' | 'timeout';

const METHOD_LABEL: Record<TerminalCardMethod, string> = {
    DEBIT: 'Débito Mercado Pago',
    CREDIT: 'Crédito Mercado Pago',
};

export function TerminalChargeModal({ amount, method, reference, draft, onPaid, onClose }: Props) {
    const [phase, setPhase] = useState<Phase>('sending');
    const [status, setStatus] = useState('PENDING');
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const charge = useRef<{ attempt: number; request: Promise<{ key: string }> } | null>(null);
    const onPaidRef = useRef(onPaid);
    const keyRef = useRef<string | null>(null);
    const doneRef = useRef(false);
    const submittedRef = useRef(false);
    const mountedRef = useRef(true);
    onPaidRef.current = onPaid;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const finalizePaidSale = async (key: string, force = false) => {
        if (submittedRef.current && !force) return;
        submittedRef.current = true;
        if (mountedRef.current) {
            setError('');
            setPhase('saving');
        }
        try {
            await onPaidRef.current(key);
            if (mountedRef.current) setPhase('paid');
        } catch (e: any) {
            submittedRef.current = false;
            if (mountedRef.current) {
                setError(e?.message || 'No se pudo registrar la venta en el sistema');
                setPhase('save_error');
            }
        }
    };

    useEffect(() => {
        if (charge.current?.attempt !== attempt) {
            charge.current = { attempt, request: startTerminalCharge(amount, method, reference, draft) };
        }
        doneRef.current = false;
        submittedRef.current = false;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const startedAt = Date.now();

        const poll = async (key: string) => {
            if (stopped || doneRef.current) return;
            try {
                const res = await getTerminalCharge(key);
                if (stopped || doneRef.current) return;
                setStatus(res.status);
                if (res.status === 'COMPLETED') {
                    doneRef.current = true;
                    // Registrar venta y enviar a cocina de inmediato sin esperar click en "Continuar"
                    void finalizePaidSale(key);
                    return;
                }
                if (res.status === 'FAILED' || res.status === 'CANCELED') {
                    setError(res.message || (res.status === 'CANCELED' ? 'Se canceló el cobro en la máquina' : 'La tarjeta fue rechazada'));
                    setPhase('failed');
                    return;
                }
            } catch {
                /* corte de red momentáneo: se sigue consultando */
            }
            if (Date.now() - startedAt > WAIT_LIMIT_MS) {
                setPhase('timeout');
                void cancelTerminalCharge(key);
                return;
            }
            timer = setTimeout(() => void poll(key), POLL_MS);
        };

        const onVisible = () => {
            if (document.visibilityState === 'visible' && keyRef.current && !doneRef.current && !stopped) {
                if (timer) clearTimeout(timer);
                void poll(keyRef.current);
            }
        };
        document.addEventListener('visibilitychange', onVisible);

        setPhase('sending');
        setError('');
        charge.current.request
            .then(({ key }) => {
                keyRef.current = key;
                if (stopped) {
                    if (!doneRef.current) void cancelTerminalCharge(key);
                    return;
                }
                setPhase('waiting');
                void poll(key);
            })
            .catch((e: any) => {
                if (stopped) return;
                setError(e?.message || 'No se pudo enviar el cobro a la máquina');
                setPhase('failed');
            });

        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisible);
            if (!doneRef.current && keyRef.current) void cancelTerminalCharge(keyRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]);

    const busy = phase === 'sending' || phase === 'waiting';
    const rejected = phase === 'failed' && status !== 'CANCELED';
    const waitingText = status === 'SENT' || status === 'PENDING'
        ? 'Pasa o acerca la tarjeta en la máquina'
        : status === 'PROCESSING'
            ? 'Procesando en la máquina…'
            : 'Esperando a la máquina…';
    const headline = phase === 'paid' || phase === 'saving'
        ? 'Pago confirmado'
        : phase === 'save_error'
            ? 'Pago aprobado · falta registrar'
            : rejected
                ? 'Pago rechazado'
                : phase === 'failed'
                    ? 'Cobro cancelado'
                    : null;

    return (
        <div className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4">
            <div className={`rounded-3xl p-6 w-full max-w-sm space-y-5 text-center shadow-2xl ${phase === 'paid' || phase === 'saving' ? 'bg-emerald-50' : rejected || phase === 'save_error' ? 'bg-red-50' : 'bg-white'}`}>
                <div className="flex justify-center">
                    {phase === 'paid'
                        ? <CheckCircle2 size={64} className="text-emerald-600" />
                        : phase === 'saving'
                            ? <Loader2 size={56} className="animate-spin text-emerald-600" />
                            : rejected || phase === 'failed' || phase === 'save_error'
                                ? <XCircle size={64} className="text-red-600" />
                                : busy
                                    ? <Loader2 size={48} className="animate-spin text-orange-500" />
                                    : <CreditCard size={48} className="text-slate-900" />}
                </div>
                <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-900">
                        {METHOD_LABEL[method]}
                    </p>
                    <p className="text-3xl font-black italic text-slate-900">${Math.round(amount).toLocaleString('es-CL')}</p>
                    {headline && <p className="mt-2 text-2xl font-black uppercase text-slate-900">{headline}</p>}
                </div>
                <p className="text-sm font-bold text-slate-900">
                    {phase === 'sending' && 'Enviando el cobro a la máquina…'}
                    {phase === 'waiting' && waitingText}
                    {phase === 'saving' && 'Registrando venta y enviando a cocina…'}
                    {phase === 'paid' && 'Pedido registrado y enviado a cocina.'}
                    {phase === 'save_error' && `La tarjeta ya fue cobrada, pero falló registrar el pedido: ${error}`}
                    {phase === 'failed' && error}
                    {phase === 'timeout' && 'La máquina no respondió. Revisa la máquina antes de reintentar.'}
                </p>
                {phase === 'paid' ? (
                    <button
                        type="button"
                        onClick={onClose}
                        className="w-full py-4 rounded-2xl bg-emerald-600 text-white font-black uppercase italic text-sm"
                    >
                        Continuar
                    </button>
                ) : phase === 'saving' ? (
                    <div className="py-3 text-xs font-black uppercase tracking-widest text-emerald-700">
                        Enviando a cocina…
                    </div>
                ) : phase === 'save_error' ? (
                    <div className="space-y-2">
                        <button
                            type="button"
                            onClick={() => { if (keyRef.current) void finalizePaidSale(keyRef.current, true); }}
                            className="w-full py-4 rounded-2xl bg-slate-900 text-white font-black uppercase italic text-sm"
                        >
                            Reintentar enviar a cocina
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-full py-2.5 rounded-2xl border-2 border-slate-900 text-slate-900 font-black uppercase italic text-xs"
                        >
                            Cerrar (no vuelve a cobrar)
                        </button>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="py-3 rounded-2xl border-2 border-slate-900 text-slate-900 font-black uppercase italic text-xs"
                        >
                            {busy ? 'Cerrar' : 'Volver'}
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => setAttempt((n) => n + 1)}
                            className="py-3 rounded-2xl bg-slate-900 text-white font-black uppercase italic text-xs disabled:opacity-40"
                        >
                            Reintentar
                        </button>
                    </div>
                )}
                {busy && (
                    <p className="text-[11px] font-bold text-slate-900">
                        Si cierras, se cancela el cobro en la Point.
                    </p>
                )}
            </div>
        </div>
    );
}
