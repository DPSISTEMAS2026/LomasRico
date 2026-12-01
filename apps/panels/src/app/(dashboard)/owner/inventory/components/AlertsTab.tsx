'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Clock, Loader2, Mail, Send, ShieldCheck, ShoppingCart, AlertTriangle } from 'lucide-react';
import { API_URL } from '../../../../../services/api';
import { authFetch } from '../../../../../services/authFetch';

export default function AlertsTab() {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [sending, setSending] = useState<'test' | 'daily' | null>(null);
    const [preview, setPreview] = useState<any>(null);
    const [logs, setLogs] = useState<any[]>([]);
    const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

    const [form, setForm] = useState({
        recipientEmail: 'd.diazaraya19@gmail.com',
        lowStockEnabled: true,
        dailySummaryEnabled: true,
        dailySummaryHour: 21,
        dailySummaryMinute: 30,
        onlyTrackedItems: true,
        strictStockEnabled: false,
    });

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const [prevRes, logsRes] = await Promise.all([
                authFetch(`${API_URL}/inventory-v2/alerts/preview`),
                authFetch(`${API_URL}/inventory-v2/alerts/logs?limit=20`),
            ]);
            if (prevRes.ok) {
                const data = await prevRes.json();
                setPreview(data);
                if (data.settings) {
                    setForm({
                        recipientEmail: data.settings.recipientEmail || 'd.diazaraya19@gmail.com',
                        lowStockEnabled: data.settings.lowStockEnabled !== false,
                        dailySummaryEnabled: data.settings.dailySummaryEnabled !== false,
                        dailySummaryHour: data.settings.dailySummaryHour ?? 21,
                        dailySummaryMinute: data.settings.dailySummaryMinute ?? 30,
                        onlyTrackedItems: data.settings.onlyTrackedItems !== false,
                        strictStockEnabled: data.settings.strictStockEnabled === true,
                    });
                }
            }
            if (logsRes.ok) setLogs(await logsRes.json());
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const saveSettings = async (override?: Partial<typeof form>) => {
        setSaving(true);
        setFeedback(null);
        const payload = override ? { ...form, ...override } : form;
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/alerts/settings`, {
                method: 'PUT',
                body: JSON.stringify(payload),
            });
            if (!res.ok) throw new Error();
            await loadAll();
            setFeedback({ ok: true, text: 'Guardado' });
        } catch {
            setFeedback({ ok: false, text: 'Error al guardar' });
        } finally {
            setSaving(false);
        }
    };

    const sendNow = async (mode: 'test' | 'daily') => {
        setSending(mode);
        setFeedback(null);
        try {
            const endpoint = mode === 'test' ? 'send-test' : 'send-daily-now';
            const res = await authFetch(`${API_URL}/inventory-v2/alerts/${endpoint}`, {
                method: 'POST',
                body: JSON.stringify({ email: form.recipientEmail }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.ok === false) throw new Error(data.error || data.message || 'Error');
            await loadAll();
            setFeedback({
                ok: true,
                text: data.skipped ? data.reason : `Enviado a ${data.recipient || form.recipientEmail}`,
            });
        } catch (e: any) {
            setFeedback({ ok: false, text: e?.message || 'Error al enviar' });
        } finally {
            setSending(null);
        }
    };

    if (loading) {
        return <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-orange-500" size={32} /></div>;
    }

    const buyList = [...(preview?.outOfStock || []), ...(preview?.lowStock || [])];

    return (
        <div className="space-y-5">
            {feedback && (
                <div className={`px-4 py-3 rounded-2xl text-sm font-bold ${feedback.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                    {feedback.text}
                </div>
            )}

            <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <ShieldCheck className={form.strictStockEnabled ? 'text-orange-500' : 'text-slate-400'} size={22} />
                    <div>
                        <p className="font-black italic uppercase tracking-tighter text-base text-slate-900">
                            Stock estricto en catálogo
                        </p>
                        <p className="text-xs font-bold text-slate-500">
                            {form.strictStockEnabled ? 'Activo: oculta agotados y descuenta al vender' : 'Desactivado: catálogo libre'}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                        if (!form.strictStockEnabled && !confirm('¿Activar stock estricto? Esto ocultará platos agotados en web/POS.')) return;
                        void saveSettings({ strictStockEnabled: !form.strictStockEnabled });
                    }}
                    className={`px-4 py-2 rounded-xl text-xs font-black uppercase transition-all ${
                        form.strictStockEnabled
                            ? 'bg-orange-500 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                >
                    {form.strictStockEnabled ? 'Activado' : 'Desactivado'}
                </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Mail className="text-orange-500" size={18} />
                            <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">Correo de avisos</h3>
                        </div>
                        <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${preview?.brevoReady ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                            {preview?.brevoReady ? 'Brevo activo' : 'Sin Brevo'}
                        </span>
                    </div>

                    <label className="block">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Destinatario</span>
                        <input
                            type="email"
                            value={form.recipientEmail}
                            onChange={(e) => setForm({ ...form, recipientEmail: e.target.value })}
                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200 outline-none focus:border-orange-500"
                        />
                    </label>

                    <div className="space-y-2">
                        <label className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl cursor-pointer">
                            <span className="font-black text-sm text-slate-900">Bajo stock inmediato</span>
                            <input type="checkbox" checked={form.lowStockEnabled} onChange={(e) => setForm({ ...form, lowStockEnabled: e.target.checked })} className="w-5 h-5 accent-orange-500" />
                        </label>
                        <label className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl cursor-pointer">
                            <span className="font-black text-sm text-slate-900">Lista nocturna de compras</span>
                            <input type="checkbox" checked={form.dailySummaryEnabled} onChange={(e) => setForm({ ...form, dailySummaryEnabled: e.target.checked })} className="w-5 h-5 accent-orange-500" />
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700 flex items-center gap-1">
                                    <Clock size={12} /> Hora envío
                                </span>
                                <div className="mt-1 flex gap-1.5">
                                    <input type="number" min={0} max={23} value={form.dailySummaryHour} onChange={(e) => setForm({ ...form, dailySummaryHour: Number(e.target.value) })} className="w-full p-2.5 bg-slate-50 rounded-xl font-black text-sm border border-slate-200 text-center" />
                                    <span className="self-center font-black">:</span>
                                    <input type="number" min={0} max={59} value={form.dailySummaryMinute} onChange={(e) => setForm({ ...form, dailySummaryMinute: Number(e.target.value) })} className="w-full p-2.5 bg-slate-50 rounded-xl font-black text-sm border border-slate-200 text-center" />
                                </div>
                            </label>
                            <label className="flex items-center gap-2 p-2.5 bg-slate-50 rounded-xl cursor-pointer self-end">
                                <input type="checkbox" checked={form.onlyTrackedItems} onChange={(e) => setForm({ ...form, onlyTrackedItems: e.target.checked })} className="w-4 h-4 accent-orange-500" />
                                <span className="text-xs font-bold text-slate-800">Solo controlados</span>
                            </label>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                        <button type="button" disabled={saving} onClick={() => void saveSettings()} className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase flex items-center gap-1.5">
                            {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Guardar
                        </button>
                        <button type="button" disabled={!!sending} onClick={() => sendNow('test')} className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-black uppercase flex items-center gap-1.5">
                            {sending === 'test' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Probar correo
                        </button>
                        <button type="button" disabled={!!sending} onClick={() => sendNow('daily')} className="px-4 py-2.5 rounded-xl bg-orange-50 text-orange-700 hover:bg-orange-100 text-xs font-black uppercase flex items-center gap-1.5">
                            {sending === 'daily' ? <Loader2 size={14} className="animate-spin" /> : <Bell size={14} />} Enviar lista hoy
                        </button>
                    </div>
                </div>

                <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <ShoppingCart className="text-orange-500" size={18} />
                            <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">Compras mañana</h3>
                        </div>
                        {preview?.totalEstimatedCost > 0 && (
                            <span className="text-sm font-black text-orange-600">
                                ~${Number(preview.totalEstimatedCost).toLocaleString('es-CL')}
                            </span>
                        )}
                    </div>

                    {buyList.length === 0 ? (
                        <div className="p-8 bg-slate-50 rounded-2xl text-center">
                            <CheckCircle2 className="mx-auto text-emerald-500 mb-1" size={26} />
                            <p className="font-black text-sm text-slate-800">Sin faltantes</p>
                        </div>
                    ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                            {buyList.map((r) => (
                                <div key={r.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl">
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            {r.status === 'OUT' && <AlertTriangle size={13} className="text-red-500" />}
                                            <p className="font-black text-sm text-slate-900">{r.name}</p>
                                        </div>
                                        <p className="text-xs text-slate-600">Stock: {r.currentStock} · Mín: {r.minStockThreshold} {r.unit}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="font-black text-sm text-orange-600">+{r.suggestedBuy} {r.unit}</p>
                                        {r.estimatedCost > 0 && <p className="text-[11px] font-bold text-slate-500">~${r.estimatedCost.toLocaleString('es-CL')}</p>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {logs.length > 0 && (
                <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm space-y-2">
                    <h3 className="text-sm font-black italic uppercase tracking-tighter text-slate-900">Enviados</h3>
                    <div className="divide-y divide-slate-100">
                        {logs.map((l) => (
                            <div key={l.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                                <div>
                                    <p className="font-black text-slate-900">{l.subject}</p>
                                    <p className="text-slate-500">{l.recipient} · {new Date(l.createdAt).toLocaleString('es-CL')}</p>
                                </div>
                                <span className={`px-2.5 py-1 rounded-full font-black uppercase text-[10px] ${l.status === 'SENT' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
                                    {l.status === 'SENT' ? 'Enviado' : 'Falló'}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
