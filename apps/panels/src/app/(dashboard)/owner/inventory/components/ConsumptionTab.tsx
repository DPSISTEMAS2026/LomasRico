'use client';

import { useEffect, useState } from 'react';
import { BarChart3, Calendar, History, Loader2, RefreshCw } from 'lucide-react';
import { API_URL } from '../../../../../services/api';
import { authFetch } from '../../../../../services/authFetch';

function toLocalYmd(d: Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function getCurrentWeekRange() {
    const now = new Date();
    const start = new Date(now);
    const day = start.getDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diffToMon);
    return { from: toLocalYmd(start), to: toLocalYmd(now) };
}

function getDaysRange(daysCount: number) {
    const now = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - (daysCount - 1));
    return { from: toLocalYmd(start), to: toLocalYmd(now) };
}

export default function ConsumptionTab() {
    const [mode, setMode] = useState<'consumption' | 'movements'>('consumption');
    const initialWeek = getCurrentWeekRange();
    const [fromDate, setFromDate] = useState<string>(initialWeek.from);
    const [toDate, setToDate] = useState<string>(initialWeek.to);
    const [preset, setPreset] = useState<'week' | '7' | '30' | '90' | 'custom'>('week');
    const [report, setReport] = useState<any | null>(null);
    const [movements, setMovements] = useState<any[]>([]);
    const [reasonFilter, setReasonFilter] = useState('');
    const [loading, setLoading] = useState(true);

    const applyPreset = (p: 'week' | '7' | '30' | '90') => {
        const range = p === 'week' ? getCurrentWeekRange() : getDaysRange(Number(p));
        setPreset(p);
        setFromDate(range.from);
        setToDate(range.to);
    };

    const load = async () => {
        setLoading(true);
        try {
            if (mode === 'consumption') {
                const qs = `from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`;
                const res = await authFetch(`${API_URL}/inventory-v2/consumption?${qs}`);
                if (res.ok) setReport(await res.json());
            } else {
                const q = reasonFilter ? `&reason=${encodeURIComponent(reasonFilter)}` : '';
                const res = await authFetch(`${API_URL}/inventory/movements/all?limit=100${q}`);
                setMovements(res.ok ? await res.json() : []);
            }
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, fromDate, toDate, reasonFilter]);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-3xl border border-slate-100 shadow-sm">
                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={() => setMode('consumption')}
                        className={`px-4 py-2 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 ${mode === 'consumption' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                    >
                        <BarChart3 size={14} /> Consumo por ventas
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode('movements')}
                        className={`px-4 py-2 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 ${mode === 'movements' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                    >
                        <History size={14} /> Movimientos
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {mode === 'consumption' ? (
                        <>
                            <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-200">
                                <Calendar size={13} className="text-orange-500" />
                                <input
                                    type="date"
                                    value={fromDate}
                                    onChange={(e) => {
                                        setPreset('custom');
                                        setFromDate(e.target.value);
                                    }}
                                    className="bg-transparent text-xs font-black text-slate-800 outline-none"
                                />
                                <span className="text-slate-400 text-xs font-black">→</span>
                                <input
                                    type="date"
                                    value={toDate}
                                    onChange={(e) => {
                                        setPreset('custom');
                                        setToDate(e.target.value);
                                    }}
                                    className="bg-transparent text-xs font-black text-slate-800 outline-none"
                                />
                            </div>
                            <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
                                <button
                                    type="button"
                                    onClick={() => applyPreset('week')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase ${preset === 'week' ? 'bg-slate-900 text-white' : 'text-slate-700'}`}
                                >
                                    Semana actual
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyPreset('7')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase ${preset === '7' ? 'bg-slate-900 text-white' : 'text-slate-700'}`}
                                >
                                    7 días
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyPreset('30')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase ${preset === '30' ? 'bg-slate-900 text-white' : 'text-slate-700'}`}
                                >
                                    30 días
                                </button>
                                <button
                                    type="button"
                                    onClick={() => applyPreset('90')}
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase ${preset === '90' ? 'bg-slate-900 text-white' : 'text-slate-700'}`}
                                >
                                    90 días
                                </button>
                            </div>
                        </>
                    ) : (
                        <select
                            value={reasonFilter}
                            onChange={(e) => setReasonFilter(e.target.value)}
                            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                        >
                            <option value="">Todos</option>
                            <option value="RESTOCK">Compras</option>
                            <option value="PRICE_UPDATE">Cambios de precio</option>
                            <option value="SALE">Ventas</option>
                            <option value="PRODUCTION">Producción</option>
                            <option value="WASTE">Mermas</option>
                            <option value="ADJUSTMENT">Conteos</option>
                        </select>
                    )}
                    <button type="button" onClick={load} className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700">
                        <RefreshCw size={15} />
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-orange-500" size={32} /></div>
            ) : mode === 'consumption' ? (
                <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2.5">
                        <div className="bg-white px-4 py-3 rounded-2xl border border-slate-100 flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-slate-500">Pedidos</span>
                            <span className="text-lg font-black italic text-slate-900">{report?.salesCount || 0}</span>
                        </div>
                        <div className="bg-white px-4 py-3 rounded-2xl border border-slate-100 flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-slate-500">Insumos usados</span>
                            <span className="text-lg font-black italic text-slate-900">{report?.items?.length || 0}</span>
                        </div>
                        <div className="bg-slate-900 text-white px-4 py-3 rounded-2xl flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase text-slate-300">Costo estimado</span>
                            <span className="text-lg font-black italic text-orange-400">
                                ${Math.round(report?.totalEstimatedCost || 0).toLocaleString('es-CL')}
                            </span>
                        </div>
                    </div>

                    <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                        {!report?.items?.length ? (
                            <p className="p-10 text-center text-sm font-bold text-slate-500">Sin ventas con receta en este período.</p>
                        ) : (
                            <div className="divide-y divide-slate-100">
                                {report.items.map((it: any) => (
                                    <div key={it.inventoryItemId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span className="font-black text-sm text-slate-900">{it.name}</span>
                                                <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">{it.category}</span>
                                            </div>
                                            <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                                                {(it.byProduct || []).slice(0, 4).map((p: any) => `${p.productName}: ${p.qty} ${it.unit}`).join(' · ')}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-4 shrink-0 text-right">
                                            <div>
                                                <p className="text-base font-black italic text-slate-900">{it.totalConsumed} {it.unit}</p>
                                                <p className="text-[10px] font-bold text-slate-500">Stock: {it.currentStock} {it.unit}</p>
                                            </div>
                                            <span className="text-sm font-black text-orange-600 min-w-[75px]">
                                                ${Number(it.estimatedCost || 0).toLocaleString('es-CL')}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                    {movements.length === 0 ? (
                        <p className="p-10 text-center text-sm font-bold text-slate-500">Sin movimientos.</p>
                    ) : (
                        <div className="divide-y divide-slate-100">
                            {movements.map((m) => {
                                const inv = m.item || m.inventoryItem;
                                return (
                                    <div key={m.id} className="p-4 flex items-center justify-between gap-3">
                                        <div>
                                            <p className="font-black text-sm text-slate-900">
                                                {inv?.name || 'Insumo'}
                                                <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 uppercase">
                                                    {m.reason}
                                                </span>
                                            </p>
                                            <p className="text-xs text-slate-600">{m.note || m.referenceId || '—'}</p>
                                            <p className="text-[10px] text-slate-400">{new Date(m.createdAt).toLocaleString('es-CL')}</p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            {m.quantity !== 0 && (
                                                <p className={`font-black text-sm ${m.quantity >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                    {m.quantity >= 0 ? `+${m.quantity}` : m.quantity} {inv?.unit || ''}
                                                </p>
                                            )}
                                            {m.unitCost ? (
                                                <p className="text-[11px] font-bold text-slate-600">${Number(m.unitCost).toLocaleString('es-CL')}/{inv?.unit || 'u'}</p>
                                            ) : null}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
