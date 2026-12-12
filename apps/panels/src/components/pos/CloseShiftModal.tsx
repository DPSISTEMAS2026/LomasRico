'use client';

import { useEffect, useState } from 'react';
import { Lock, Loader2, AlertTriangle } from 'lucide-react';
import { authFetch } from '../../services/authFetch';
import { API_URL } from '../../services/api';
import type { CashierShift, ShiftTransaction } from '@lomasrico/shared-types';

const METHOD_LABEL: Record<string, string> = {
    CASH: 'Efectivo',
    DEBIT: 'Débito',
    CREDIT: 'Crédito',
    TRANSFER: 'Transferencia',
    MERCADO_PAGO: 'MercadoPago',
    TUU: 'Web TUU',
    EDENRED: 'Edenred',
    PLUXEE: 'Pluxee',
    JUNAEB: 'Junaeb',
    FOOD_CARD: 'Tarjeta alimentación',
    OTHER: 'Otro',
};

interface Props {
    shift: CashierShift;
    onSuccess: () => void;
    onClose: () => void;
}

type OpenTable = { number: number; name: string };

export function CloseShiftModal({ shift, onSuccess, onClose }: Props) {
    const [liveShift, setLiveShift] = useState<CashierShift>(shift);
    const [loadingShift, setLoadingShift] = useState(true);
    const [endAmount, setEndAmount] = useState('');
    const [note, setNote] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [openTables, setOpenTables] = useState<OpenTable[] | null>(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            // Siempre recargar el turno desde el servidor al abrir el modal para evitar totales desactualizados
            const cashierId = shift?.cashierId || (shift as any)?.cashier?.id;
            const refreshPromise = cashierId
                ? authFetch(`${API_URL}/shifts/active/${cashierId}`)
                    .then((r) => (r.ok ? r.json() : null))
                    .then((fresh) => {
                        if (!cancelled && fresh && fresh.id === shift.id) {
                            setLiveShift(fresh);
                        }
                    })
                    .catch(() => {})
                    .finally(() => {
                        if (!cancelled) setLoadingShift(false);
                    })
                : Promise.resolve().then(() => {
                    if (!cancelled) setLoadingShift(false);
                });

            const tablesPromise = (async () => {
                try {
                    const res = await authFetch(`${API_URL}/shifts/floor/open-tables`);
                    if (!res.ok) throw new Error('No se pudo revisar mesas abiertas');
                    const data = (await res.json()) as OpenTable[];
                    if (!cancelled) setOpenTables(Array.isArray(data) ? data : []);
                } catch {
                    try {
                        const res = await authFetch(`${API_URL}/tables`);
                        if (!res.ok) throw new Error('fail');
                        const tables = (await res.json()) as any[];
                        const open = (tables || [])
                            .filter((t) => t?.occupied || Number(t?.openTotal) > 0 || (t?.guests || []).some((g: any) => g?.openSale))
                            .map((t) => ({ number: t.number, name: t.name || `Mesa ${t.number}` }));
                        if (!cancelled) setOpenTables(open);
                    } catch {
                        if (!cancelled) setOpenTables([]);
                    }
                }
            })();

            await Promise.all([refreshPromise, tablesPromise]);
        })();
        return () => { cancelled = true; };
    }, [shift?.id, shift?.cashierId]);

    const summary = (liveShift as any)?.cashSummary as
        | {
            expectedCash: number;
            salesCount?: number;
            byMethod: Record<string, number>;
            expenses: number;
            withdrawals: number;
            refunds: number;
            tipsTotal?: number;
            tipsCash?: number;
            shippingTotal?: number;
            courierPay?: number;
            courierFree?: number;
            cashierOwnCash?: number;
            adminCashTotal?: number;
            adminCashBySeller?: { id: string; name: string; count: number; total: number }[];
        }
        | undefined;
    const systemAmount = Number(summary?.expectedCash ?? liveShift?.startAmount ?? 0);
    const methodRows = Object.entries(summary?.byMethod || {}).filter(([, v]) => v !== 0);
    const tipsTotal = Math.round(Number(summary?.tipsTotal || 0));
    const tipsCash = Math.round(Number(summary?.tipsCash || 0));
    const shippingTotal = Math.round(Number(summary?.shippingTotal || 0));
    const courierPay = Math.round(Number(summary?.courierPay || 0));
    const courierFree = Math.round(Number(summary?.courierFree || 0));
    const cashierOwnCash = Math.round(Number(summary?.cashierOwnCash ?? 0));
    const adminCashTotal = Math.round(Number(summary?.adminCashTotal || 0));
    const adminCashBySeller = summary?.adminCashBySeller || [];
    const withdrawalRows = (liveShift?.transactions || []).filter((t: ShiftTransaction) => t.type === 'WITHDRAWAL');

    const countedAmount = parseFloat(endAmount) || 0;
    const diff = countedAmount - systemAmount;
    const hasOpenTables = (openTables?.length || 0) > 0;
    const openLabels = (openTables || []).map((t) => t.name || `Mesa ${t.number}`).join(', ');

    const handleClose = async () => {
        if (hasOpenTables) {
            setError(`No puedes cerrar el turno: hay mesas abiertas (${openLabels}). Cóbralas o ciérralas en Salón antes.`);
            return;
        }
        if (endAmount === '') { setError('Ingresa el efectivo contado'); return; }
        setLoading(true);
        setError('');
        try {
            const res = await authFetch(`${API_URL}/shifts/${shift.id}/close`, {
                method: 'POST',
                body: JSON.stringify({ endAmount: countedAmount, note })
            });
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                const msg = Array.isArray(d.message) ? d.message.join(' ') : (d.message || 'Error al cerrar turno');
                throw new Error(msg);
            }
            onSuccess();
        } catch (e: any) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    };

    const openTime = liveShift?.openingTime ? new Date(liveShift.openingTime).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '--:--';
    const salesCount = summary?.salesCount ?? (liveShift?.transactions || []).filter((t: ShiftTransaction) => t.type === 'SALE_INCOME').length;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
            <div className="bg-white rounded-[3rem] p-10 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-300 max-h-[90vh] overflow-y-auto">
                <div className="text-center mb-8">
                    <div className="w-20 h-20 rounded-[2rem] bg-red-50 flex items-center justify-center mx-auto mb-4">
                        <Lock size={36} className="text-red-500" />
                    </div>
                    <h2 className="text-3xl font-black italic uppercase tracking-tighter text-slate-900">Cierre de Caja</h2>
                    <p className="text-slate-800 font-bold text-xs uppercase tracking-widest mt-1">Turno abierto desde las {openTime}</p>
                </div>

                {loadingShift || openTables === null ? (
                    <div className="mb-6 flex items-center justify-center gap-2 text-slate-500 text-xs font-bold uppercase">
                        <Loader2 size={14} className="animate-spin" /> Actualizando totales y mesas…
                    </div>
                ) : hasOpenTables ? (
                    <div className="mb-6 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 flex gap-3 items-start">
                        <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={22} />
                        <div>
                            <p className="text-sm font-black text-amber-900 uppercase tracking-tight">Mesas abiertas</p>
                            <p className="text-xs font-bold text-amber-800 mt-1 leading-relaxed">
                                No puedes cerrar el turno mientras haya mesas abiertas: <span className="text-amber-950">{openLabels}</span>.
                                Cóbralas o ciérralas en Salón antes.
                            </p>
                        </div>
                    </div>
                ) : null}

                {/* Resumen del turno */}
                <div className="grid grid-cols-3 gap-4 mb-8">
                    <div className="bg-slate-50 rounded-2xl p-4 text-center">
                        <p className="text-[9px] font-black uppercase text-slate-800 tracking-widest">Efectivo Inicial</p>
                        <p className="text-lg font-black italic text-slate-900 mt-1">${Number(liveShift?.startAmount || 0).toLocaleString('es-CL')}</p>
                    </div>
                    <div className="bg-slate-50 rounded-2xl p-4 text-center">
                        <p className="text-[9px] font-black uppercase text-slate-800 tracking-widest">Ventas</p>
                        <p className="text-lg font-black italic text-orange-500 mt-1">{salesCount}</p>
                    </div>
                    <div className="bg-slate-50 rounded-2xl p-4 text-center">
                        <p className="text-[9px] font-black uppercase text-slate-800 tracking-widest">Efectivo esperado</p>
                        <p className="text-lg font-black italic text-green-600 mt-1">${systemAmount.toLocaleString('es-CL')}</p>
                    </div>
                </div>

                {(methodRows.length > 0 || summary?.withdrawals || summary?.expenses || summary?.refunds || tipsTotal > 0 || shippingTotal > 0 || courierPay > 0 || adminCashTotal > 0) ? (
                    <div className="bg-slate-50 rounded-2xl p-4 mb-6 space-y-1.5">
                        {methodRows.map(([method, total]) => (
                            <div key={method}>
                                <div className="flex justify-between text-xs font-black uppercase text-slate-900">
                                    <span>{METHOD_LABEL[method] || method}</span>
                                    <span>${total.toLocaleString('es-CL')}</span>
                                </div>
                                {method === 'CASH' && adminCashTotal > 0 && (
                                    <div className="mt-1 mb-1.5 pl-2.5 border-l-2 border-orange-300 space-y-0.5">
                                        {cashierOwnCash > 0 && (
                                            <div className="flex justify-between text-[10px] font-bold uppercase text-slate-600">
                                                <span>↳ Cajera</span>
                                                <span>${cashierOwnCash.toLocaleString('es-CL')}</span>
                                            </div>
                                        )}
                                        {adminCashBySeller.map((a) => (
                                            <div key={a.id} className="flex justify-between text-[10px] font-black uppercase text-orange-700">
                                                <span>↳ {a.name} ({a.count})</span>
                                                <span>${Math.round(a.total).toLocaleString('es-CL')}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                        {shippingTotal > 0 && (
                            <div className="flex justify-between text-xs font-black uppercase text-sky-700 pt-2 border-t border-slate-200 mt-2">
                                <span>Reparto cobrado</span>
                                <span>${shippingTotal.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {courierPay > 0 && (
                            <div className="flex justify-between text-xs font-black uppercase text-sky-700">
                                <span>Pago repartidor</span>
                                <span>${courierPay.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {courierFree > 0 && (
                            <div className="flex justify-between text-xs font-bold uppercase text-sky-600">
                                <span>Gratis al cliente</span>
                                <span>${courierFree.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {tipsTotal > 0 && (
                            <div className="flex justify-between text-xs font-black uppercase text-emerald-700 pt-2 border-t border-slate-200 mt-2">
                                <span>Propinas</span>
                                <span>${tipsTotal.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {tipsCash > 0 && (
                            <div className="flex justify-between text-[10px] font-bold uppercase text-emerald-600/80 pl-2">
                                <span>↳ En efectivo (cajón)</span>
                                <span>${tipsCash.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {!!summary?.withdrawals && (
                            <div className="space-y-0.5 pt-1">
                                <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                    <span>Retiros</span><span>-${summary.withdrawals.toLocaleString('es-CL')}</span>
                                </div>
                                {withdrawalRows.map((w: any) => (
                                    <div key={w.id} className="flex justify-between text-[10px] font-bold uppercase text-red-600/80 pl-2">
                                        <span>
                                            · {w.description || 'Retiro'}{' '}
                                            {w.createdAt ? `(${new Date(w.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })})` : ''}
                                        </span>
                                        <span>-${Number(w.amount).toLocaleString('es-CL')}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        {!!summary?.expenses && (
                            <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                <span>Gastos</span><span>-${summary.expenses.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {!!summary?.refunds && (
                            <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                <span>Devoluciones</span><span>-${summary.refunds.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                    </div>
                ) : null}

                {/* Efectivo contado */}
                <div className="mb-4">
                    <label className="block text-[10px] font-black uppercase text-slate-800 tracking-widest mb-2">Efectivo Contado en Caja</label>
                    <div className="relative">
                        <span className="absolute left-5 top-1/2 -translate-y-1/2 font-black text-slate-800 text-xl">$</span>
                        <input
                            type="number"
                            min="0"
                            value={endAmount}
                            onChange={e => setEndAmount(e.target.value)}
                            disabled={hasOpenTables}
                            className="w-full pl-10 pr-5 py-5 border-2 border-slate-100 rounded-2xl font-black text-3xl text-slate-900 focus:outline-none focus:border-red-400 transition-all text-center disabled:opacity-50"
                            placeholder="0"
                            autoFocus
                        />
                    </div>
                </div>

                {/* Diferencia */}
                {endAmount !== '' && !hasOpenTables && (
                    <div className={`rounded-2xl p-4 mb-4 flex items-center justify-between ${Math.abs(diff) < 100 ? 'bg-green-50' : diff > 0 ? 'bg-blue-50' : 'bg-red-50'}`}>
                        <span className="text-xs font-black uppercase text-slate-500">Diferencia</span>
                        <span className={`text-xl font-black italic ${diff > 0 ? 'text-blue-600' : diff < 0 ? 'text-red-600' : 'text-green-600'}`}>
                            {diff > 0 ? '+' : ''}{diff.toLocaleString('es-CL')}
                        </span>
                    </div>
                )}

                {/* Nota */}
                <div className="mb-6">
                    <label className="block text-[10px] font-black uppercase text-slate-800 tracking-widest mb-2">Nota (opcional)</label>
                    <textarea
                        value={note}
                        onChange={e => setNote(e.target.value)}
                        disabled={hasOpenTables}
                        className="w-full border-2 border-slate-100 rounded-2xl p-4 font-bold text-sm text-slate-700 focus:outline-none focus:border-slate-300 transition-all resize-none disabled:opacity-50"
                        rows={2}
                        placeholder="Observaciones del turno..."
                    />
                </div>

                {error && <p className="text-red-500 text-xs font-bold mb-4 text-center">{error}</p>}

                <div className="flex gap-3">
                    <button onClick={onClose} className="flex-1 py-4 rounded-2xl border-2 border-slate-100 text-slate-800 font-black uppercase italic text-sm hover:border-slate-300 transition-all">
                        Cancelar
                    </button>
                    <button
                        onClick={handleClose}
                        disabled={loading || loadingShift || hasOpenTables || openTables === null}
                        className="flex-1 py-4 rounded-2xl bg-red-500 text-white font-black uppercase italic text-sm hover:bg-red-600 transition-all shadow-lg flex items-center justify-center gap-2 disabled:opacity-40 disabled:hover:bg-red-500"
                    >
                        {loading ? <Loader2 size={18} className="animate-spin" /> : <Lock size={18} />}
                        Cerrar Turno
                    </button>
                </div>
            </div>
        </div>
    );
}
