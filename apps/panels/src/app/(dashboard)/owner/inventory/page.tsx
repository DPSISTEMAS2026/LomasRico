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
    { key: 'production', short: 'Salsas', full: 'Salsas y Prep.', icon: Factory },
    { key: 'consumption', short: 'Consumo', full: 'Consumo', icon: BarChart3 },
    { key: 'alerts', short: 'Avisos', full: 'Avisos', icon: Bell },
    { key: 'sheets', short: 'Recetas', full: 'Recetas', icon: ChefHat },
];

export default function InventoryModulePage() {
    const [tab, setTab] = useState<TabKey>('stock');
    const [visitedTabs, setVisitedTabs] = useState<Set<TabKey>>(() => new Set(['stock']));
    const [initialProductId, setInitialProductId] = useState<string | null>(null);
    const [items, setItems] = useState<InventoryItemRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);

    const selectTab = useCallback((nextTab: TabKey) => {
        setTab(nextTab);
        setVisitedTabs((prev) => {
            if (prev.has(nextTab)) return prev;
            const next = new Set(prev);
            next.add(nextTab);
            return next;
        });
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const t = params.get('tab') as TabKey | null;
        const pid = params.get('productId');
        if (t && TABS.some((x) => x.key === t)) selectTab(t);
        if (pid) {
            selectTab('sheets');
            setInitialProductId(pid);
        }
    }, [selectTab]);

    const loadInventory = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await authFetch(`${API_URL}/inventory?includeInactive=true`, { cache: 'no-store' });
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

    const upsertItem = useCallback((updated: InventoryItemRow) => {
        if (!updated?.id) return;
        setItems((prev) => {
            const exists = prev.some((i) => i.id === updated.id);
            if (exists) return prev.map((i) => (i.id === updated.id ? { ...i, ...updated } : i));
            return [...prev, updated].sort((a, b) => a.name.localeCompare(b.name, 'es'));
        });
    }, []);

    const removeItem = useCallback((id: string) => {
        setItems((prev) => prev.filter((i) => i.id !== id));
    }, []);

    useEffect(() => {
        void loadInventory();
    }, [loadInventory]);

    const activeItems = useMemo(() => items.filter((i) => i.isActive !== false), [items]);

    const kpis = useMemo(() => {
        const total = activeItems.length;
        const tracked = activeItems.filter((i) => i.trackStock).length;
        const lowOrOut = activeItems.filter(
            (i) => i.trackStock && (i.currentStock <= 0 || (i.minStockThreshold > 0 && i.currentStock <= i.minStockThreshold)),
        ).length;
        const totalValue = activeItems.reduce(
            (sum, i) => sum + Math.max(0, Number(i.currentStock) || 0) * (Number(i.costPerUnit) || 0),
            0,
        );
        return { total, tracked, lowOrOut, totalValue };
    }, [activeItems]);

    return (
        <div className="space-y-4 md:space-y-5 animate-in fade-in duration-500 pb-12 min-w-0 overflow-x-hidden">
            {/* Header */}
            <header className="flex items-center justify-between gap-3">
                <div className="min-w-0 pl-14 lg:pl-0">
                    <h1 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase leading-none text-slate-900 flex items-center gap-3">
                        <ClipboardList className="text-orange-500 shrink-0 hidden sm:inline" size={34} />
                        Inventario
                    </h1>
                </div>

                <button
                    type="button"
                    onClick={() => void loadInventory()}
                    className="p-2.5 sm:p-3 rounded-2xl bg-white border border-slate-100 text-slate-800 hover:text-orange-500 shadow-sm shrink-0"
                    title="Actualizar"
                >
                    <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                </button>
            </header>

            {loadError && (
                <div className="bg-red-50 border border-red-200 rounded-3xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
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

            {/* KPIs adaptados a móvil sin aplastarse */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="bg-white px-3 py-2.5 sm:px-4 sm:py-3 rounded-2xl border border-slate-100 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 min-w-0">
                    <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-500 truncate">Activos</span>
                    <span className="text-lg sm:text-xl font-black italic text-slate-900 leading-tight">
                        {kpis.total}
                        <span className="hidden md:inline text-[11px] font-bold not-italic text-slate-400 ml-1">({kpis.tracked} ctrl)</span>
                    </span>
                </div>
                <div
                    className={`px-3 py-2.5 sm:px-4 sm:py-3 rounded-2xl border shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 min-w-0 ${
                        kpis.lowOrOut > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-slate-100'
                    }`}
                >
                    <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-600 flex items-center gap-1 truncate">
                        <AlertTriangle size={11} className={kpis.lowOrOut > 0 ? 'text-red-600 shrink-0' : 'text-slate-400 shrink-0'} />
                        <span className="truncate">Críticos</span>
                    </span>
                    <span className={`text-lg sm:text-xl font-black italic leading-tight ${kpis.lowOrOut > 0 ? 'text-red-600' : 'text-slate-900'}`}>
                        {kpis.lowOrOut}
                    </span>
                </div>
                <div className="bg-slate-900 text-white px-3 py-2.5 sm:px-4 sm:py-3 rounded-2xl shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 min-w-0">
                    <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-slate-300 truncate">Bodega</span>
                    <span className="text-base sm:text-xl font-black italic text-orange-400 leading-tight truncate">
                        ${Math.round(kpis.totalValue).toLocaleString('es-CL')}
                    </span>
                </div>
            </div>

            {/* Pestañas en 1 sola línea deslizable en móvil */}
            <div className="flex overflow-x-auto no-scrollbar gap-1 p-1.5 bg-slate-100 rounded-2xl md:grid md:grid-cols-5">
                {TABS.map((t) => {
                    const Icon = t.icon;
                    const active = tab === t.key;
                    return (
                        <button
                            key={t.key}
                            type="button"
                            onClick={() => selectTab(t.key)}
                            className={`shrink-0 whitespace-nowrap py-2.5 px-3.5 md:px-2 rounded-xl font-black uppercase italic text-[11px] md:text-xs tracking-tight flex items-center justify-center gap-1.5 transition-all ${
                                active ? 'bg-slate-900 text-white shadow-md' : 'text-slate-700 hover:bg-white/60'
                            }`}
                        >
                            <Icon size={14} className={active ? 'text-orange-400 shrink-0' : 'shrink-0'} />
                            <span className="md:hidden">{t.short}</span>
                            <span className="hidden md:inline">{t.full}</span>
                        </button>
                    );
                })}
            </div>

            {loading && items.length === 0 ? (
                <div className="py-20 flex flex-col items-center">
                    <Loader2 className="animate-spin text-orange-500 mb-3" size={40} />
                    <p className="text-xs font-black uppercase italic text-slate-700">Cargando bodega...</p>
                </div>
            ) : (
                <>
                    <div className={tab === 'stock' ? 'block' : 'hidden'}>
                        <StockTab items={items} onRefresh={loadInventory} onItemChange={upsertItem} onItemRemove={removeItem} />
                    </div>
                    {visitedTabs.has('production') && (
                        <div className={tab === 'production' ? 'block' : 'hidden'}>
                            <ProductionTab items={activeItems} onRefresh={loadInventory} />
                        </div>
                    )}
                    {visitedTabs.has('consumption') && (
                        <div className={tab === 'consumption' ? 'block' : 'hidden'}>
                            <ConsumptionTab />
                        </div>
                    )}
                    {visitedTabs.has('alerts') && (
                        <div className={tab === 'alerts' ? 'block' : 'hidden'}>
                            <AlertsTab />
                        </div>
                    )}
                    {visitedTabs.has('sheets') && (
                        <div className={tab === 'sheets' ? 'block' : 'hidden'}>
                            <SheetsTab inventory={activeItems} onInventoryRefresh={loadInventory} initialProductId={initialProductId} />
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
