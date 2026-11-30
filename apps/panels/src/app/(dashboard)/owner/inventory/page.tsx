'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    BarChart3,
    Bell,
    ChefHat,
    ClipboardList,
    Factory,
    Loader2,
    Package,
    RefreshCw,
} from 'lucide-react';
import { API_URL } from '../../../../services/api';
import { authFetch } from '../../../../services/authFetch';
import StockTab, { type InventoryItemRow } from './components/StockTab';
import SheetsTab from './components/SheetsTab';
import ProductionTab from './components/ProductionTab';
import ConsumptionTab from './components/ConsumptionTab';
import AlertsTab from './components/AlertsTab';

type TabKey = 'stock' | 'sheets' | 'production' | 'consumption' | 'alerts';

const TABS: { key: TabKey; short: string; full: string; icon: any }[] = [
    { key: 'stock', short: 'Insumos', full: 'Insumos', icon: Package },
    { key: 'sheets', short: 'Recetas', full: 'Recetas', icon: ChefHat },
    { key: 'production', short: 'Salsas', full: 'Salsas y Prep.', icon: Factory },
    { key: 'consumption', short: 'Consumo', full: 'Consumo', icon: BarChart3 },
    { key: 'alerts', short: 'Avisos', full: 'Avisos', icon: Bell },
];

export default function InventoryModulePage() {
    const [tab, setTab] = useState<TabKey>('stock');
    const [initialProductId, setInitialProductId] = useState<string | null>(null);
    const [items, setItems] = useState<InventoryItemRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const t = params.get('tab') as TabKey | null;
        const pid = params.get('productId');
        if (t && TABS.some((x) => x.key === t)) setTab(t);
        if (pid) {
            setTab('sheets');
            setInitialProductId(pid);
        }
    }, []);

    const loadInventory = useCallback(async () => {
        setLoadError(null);
        try {
            const res = await authFetch(`${API_URL}/inventory`, { cache: 'no-store' });
            if (res.ok) {
                setItems(await res.json());
            } else {
                const body = await res.json().catch(() => ({}));
                setLoadError({
                    status: res.status,
                    message: body?.message || (res.status === 401 ? 'Sesión vencida o inválida' : `Error ${res.status}`),
                });
            }
        } catch (e: any) {
            console.error('Error cargando inventario:', e);
            setLoadError({ status: 0, message: e?.message || 'Sin conexión con la API' });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadInventory();
    }, [loadInventory]);

    const kpis = useMemo(() => {
        const total = items.length;
        const tracked = items.filter((i) => i.trackStock).length;
        const lowOrOut = items.filter(
            (i) => i.trackStock && (i.currentStock <= 0 || (i.minStockThreshold > 0 && i.currentStock <= i.minStockThreshold)),
        ).length;
        const totalValue = items.reduce(
            (sum, i) => sum + Math.max(0, Number(i.currentStock) || 0) * (Number(i.costPerUnit) || 0),
            0,
        );
        return { total, tracked, lowOrOut, totalValue };
    }, [items]);

    return (
        <div className="space-y-4 md:space-y-6 animate-in fade-in duration-500 pb-12 min-w-0">
            {/* Header */}
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 pl-14 lg:pl-0">
                    <h1 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase leading-none text-slate-900 flex items-center gap-3">
                        <ClipboardList className="text-orange-500 shrink-0 hidden sm:inline" size={36} />
                        Inventario
                    </h1>
                </div>

                <button
                    type="button"
                    onClick={() => void loadInventory()}
                    className="p-3 rounded-2xl bg-white border border-slate-100 text-slate-800 hover:text-orange-500 shadow-sm"
                    title="Actualizar"
                >
                    <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                </button>
            </header>

            {/* Error de carga / sesión vencida */}
            {loadError && (
                <div className="bg-red-50 border border-red-200 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p className="font-black text-sm text-red-700 uppercase">
                            {loadError.status === 401 ? 'Sesión expirada o de otro entorno' : 'No se pudieron cargar los insumos'}
                        </p>
                        <p className="text-xs font-bold text-red-600 mt-0.5">{loadError.message}</p>
                    </div>
                    {loadError.status === 401 && (
                        <button
                            type="button"
                            onClick={() => {
                                localStorage.removeItem('lr_token');
                                localStorage.removeItem('lr_user');
                                window.location.href = '/login';
                            }}
                            className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase tracking-wider"
                        >
                            Volver a iniciar sesión
                        </button>
                    )}
                </div>
            )}

            {/* KPIs compactos */}
            <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-white px-4 py-3 rounded-2xl border border-slate-100 shadow-sm flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Insumos</span>
                    <span className="text-xl font-black italic text-slate-900">{kpis.total} <span className="text-[11px] font-bold not-italic text-slate-400">({kpis.tracked} ctrl)</span></span>
                </div>
                <div className={`px-4 py-3 rounded-2xl border shadow-sm flex items-center justify-between ${kpis.lowOrOut > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-slate-100'}`}>
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-600 flex items-center gap-1">
                        <AlertTriangle size={12} className={kpis.lowOrOut > 0 ? 'text-red-600' : 'text-slate-400'} /> Bajo mínimo
                    </span>
                    <span className={`text-xl font-black italic ${kpis.lowOrOut > 0 ? 'text-red-600' : 'text-slate-900'}`}>{kpis.lowOrOut}</span>
                </div>
                <div className="bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-sm flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">Valorizado</span>
                    <span className="text-xl font-black italic text-orange-400">${Math.round(kpis.totalValue).toLocaleString('es-CL')}</span>
                </div>
            </div>

            {/* Sistema de pestañas */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 p-1.5 bg-slate-100 rounded-2xl">
                {TABS.map((t) => {
                    const Icon = t.icon;
                    const active = tab === t.key;
                    return (
                        <button
                            key={t.key}
                            type="button"
                            onClick={() => setTab(t.key)}
                            className={`py-2.5 px-2 rounded-xl font-black uppercase italic text-[10px] md:text-xs tracking-tight flex items-center justify-center gap-1.5 transition-all ${
                                active ? 'bg-slate-900 text-white shadow-lg' : 'text-slate-800 hover:bg-white/60'
                            }`}
                        >
                            <Icon size={14} className={active ? 'text-orange-400' : ''} />
                            <span className="md:hidden">{t.short}</span>
                            <span className="hidden md:inline">{t.full}</span>
                        </button>
                    );
                })}
            </div>

            {/* Contenido de pestaña activa */}
            {loading && items.length === 0 ? (
                <div className="py-20 flex flex-col items-center">
                    <Loader2 className="animate-spin text-orange-500 mb-3" size={40} />
                    <p className="text-xs font-black uppercase italic text-slate-700">Cargando bodega...</p>
                </div>
            ) : (
                <>
                    {tab === 'stock' && <StockTab items={items} onRefresh={loadInventory} />}
                    {tab === 'sheets' && <SheetsTab inventory={items} onInventoryRefresh={loadInventory} initialProductId={initialProductId} />}
                    {tab === 'production' && <ProductionTab items={items} onRefresh={loadInventory} />}
                    {tab === 'consumption' && <ConsumptionTab />}
                    {tab === 'alerts' && <AlertsTab />}
                </>
            )}
        </div>
    );
}
