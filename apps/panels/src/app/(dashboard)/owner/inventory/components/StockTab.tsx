'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import {
    AlertTriangle,
    ArrowDownRight,
    ArrowUpRight,
    Check,
    ClipboardCheck,
    EyeOff,
    History,
    Layers,
    Loader2,
    MoreHorizontal,
    Package,
    Pencil,
    PlusCircle,
    Power,
    RotateCcw,
    Search,
    ShieldCheck,
    Trash2,
    TrendingDown,
    TrendingUp,
    X,
} from 'lucide-react';
import { API_URL } from '../../../../../services/api';
import { authFetch } from '../../../../../services/authFetch';

const ResponsiveContainer = dynamic(() => import('recharts').then((m) => m.ResponsiveContainer), { ssr: false });
const LineChart = dynamic(() => import('recharts').then((m) => m.LineChart), { ssr: false });
const Line = dynamic(() => import('recharts').then((m) => m.Line), { ssr: false });
const XAxis = dynamic(() => import('recharts').then((m) => m.XAxis), { ssr: false });
const YAxis = dynamic(() => import('recharts').then((m) => m.YAxis), { ssr: false });
const CartesianGrid = dynamic(() => import('recharts').then((m) => m.CartesianGrid), { ssr: false });
const Tooltip = dynamic(() => import('recharts').then((m) => m.Tooltip), { ssr: false });

export type InventoryItemRow = {
    id: string;
    name: string;
    category: string;
    currentStock: number;
    unit: 'KG' | 'LT' | 'UN' | string;
    costPerUnit: number;
    type: 'RAW' | 'PREPARATION' | 'RETAIL' | string;
    role: string;
    minStockThreshold: number;
    targetStock: number;
    trackStock: boolean;
    supplier?: string;
    isActive?: boolean;
    productionRecipe?: any;
};

type Props = {
    items: InventoryItemRow[];
    onRefresh: () => Promise<void> | void;
    onItemChange?: (updated: InventoryItemRow) => void;
    onItemRemove?: (id: string) => void;
    openCreateTrigger?: number;
};

const EMPTY_NEW_ITEM = {
    name: '',
    category: 'PROTEÍNAS',
    unit: 'KG',
    type: 'RAW',
    role: 'BASE',
    purchaseMode: 'UNIT' as 'UNIT' | 'BUNCH',
    purchasePrice: '',
    yieldPct: '100',
    currentStock: '',
    packCount: '1',
    packWeight: '',
    packPrice: '',
    minStockThreshold: '3',
    targetStock: '8',
    trackStock: true,
    supplier: '',
};

export default function StockTab({ items, onRefresh, onItemChange, onItemRemove }: Props) {
    const [search, setSearch] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('TODOS');
    const [onlyLow, setOnlyLow] = useState(false);
    const [onlyTracked, setOnlyTracked] = useState(false);
    const [showInactive, setShowInactive] = useState(false);
    const [expandedMoreId, setExpandedMoreId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

    const [showCreate, setShowCreate] = useState(false);
    const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM);

    const [editItem, setEditItem] = useState<InventoryItemRow | null>(null);
    const [editForm, setEditForm] = useState<any>(null);

    const [restockItem, setRestockItem] = useState<InventoryItemRow | null>(null);
    const [restockForm, setRestockForm] = useState({
        mode: 'UNIT' as 'UNIT' | 'BUNCH',
        quantity: '',
        unitCost: '',
        yieldPct: '100',
        packCount: '1',
        packWeight: '',
        packPrice: '',
        note: '',
    });

    const [adjustItem, setAdjustItem] = useState<InventoryItemRow | null>(null);
    const [adjustStock, setAdjustStock] = useState('');
    const [adjustNote, setAdjustNote] = useState('');

    const [wasteItem, setWasteItem] = useState<InventoryItemRow | null>(null);
    const [wasteForm, setWasteForm] = useState({ quantity: '', reason: 'EXPIRED', note: '' });

    const [historyItem, setHistoryItem] = useState<InventoryItemRow | null>(null);
    const [historyRows, setHistoryRows] = useState<any[]>([]);
    const [priceHistory, setPriceHistory] = useState<{ currentCost: number; changePct: number; points: any[] } | null>(null);
    const [loadingHistory, setLoadingHistory] = useState(false);

    const [usageItem, setUsageItem] = useState<InventoryItemRow | null>(null);
    const [usageData, setUsageData] = useState<any | null>(null);
    const [loadingUsage, setLoadingUsage] = useState(false);

    const inactiveCount = useMemo(() => items.filter((i) => i.isActive === false).length, [items]);

    const categories = useMemo(() => {
        const set = new Set<string>(['TODOS']);
        for (const i of items) {
            if (!showInactive && i.isActive === false) continue;
            if (i.category) set.add(i.category.toUpperCase());
        }
        return [...set];
    }, [items, showInactive]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const urgency = (i: InventoryItemRow) => {
            if (i.isActive === false) return 3;
            const watched = i.trackStock || i.minStockThreshold > 0;
            if (watched && i.currentStock <= 0) return 0;
            if (watched && i.minStockThreshold > 0 && i.currentStock <= i.minStockThreshold) return 1;
            return 2;
        };

        return items
            .filter((i) => {
                const active = i.isActive !== false;
                if (showInactive ? active : !active) return false;
                if (selectedCategory !== 'TODOS' && (i.category || 'GENERAL').toUpperCase() !== selectedCategory) return false;
                if (onlyTracked && !i.trackStock) return false;
                if (onlyLow && !((i.trackStock || i.minStockThreshold > 0) && (i.currentStock <= 0 || (i.minStockThreshold > 0 && i.currentStock <= i.minStockThreshold)))) {
                    return false;
                }
                if (q && !i.name.toLowerCase().includes(q) && !(i.supplier || '').toLowerCase().includes(q)) return false;
                return true;
            })
            .sort((a, b) => {
                const diff = urgency(a) - urgency(b);
                return diff !== 0 ? diff : a.name.localeCompare(b.name, 'es');
            });
    }, [items, selectedCategory, onlyLow, onlyTracked, showInactive, search]);

    const existingSuggestions = useMemo(() => {
        const q = newItem.name.trim().toLowerCase();
        const archived = items.filter((x) => x.isActive === false);
        const pool = q ? items : archived;
        return pool
            .filter((x) => !q || x.name.toLowerCase().includes(q) || (x.category || '').toLowerCase().includes(q))
            .slice(0, 8);
    }, [newItem.name, items]);

    const showMsg = (ok: boolean, text: string) => {
        setFeedback({ ok, text });
        setTimeout(() => setFeedback(null), 4000);
    };

    const syncUpdatedItem = async (res: Response) => {
        const updated = await res.json().catch(() => null);
        if (updated?.id && onItemChange) {
            onItemChange(updated);
        } else {
            await onRefresh();
        }
    };

    const openCreateModal = () => {
        setNewItem(EMPTY_NEW_ITEM);
        setShowCreate(true);
    };

    const toggleActive = async (item: InventoryItemRow) => {
        const nextActive = item.isActive === false;
        setExpandedMoreId(null);
        onItemChange?.({ ...item, isActive: nextActive });
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${item.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ isActive: nextActive }),
            });
            if (!res.ok) throw new Error();
            await syncUpdatedItem(res);
            showMsg(true, nextActive ? `${item.name} activado` : `${item.name} desactivado`);
        } catch {
            onItemChange?.(item);
            showMsg(false, 'No se pudo cambiar el estado del insumo');
        } finally {
            setSaving(false);
        }
    };

    const handleReactivate = async (existing: InventoryItemRow) => {
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${existing.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ isActive: true, trackStock: true }),
            });
            if (!res.ok) throw new Error();
            setShowCreate(false);
            await syncUpdatedItem(res);
            showMsg(true, `${existing.name} reactivado en bodega`);
        } catch {
            showMsg(false, 'No se pudo reactivar el insumo');
        } finally {
            setSaving(false);
        }
    };

    const toggleTrack = async (item: InventoryItemRow) => {
        const nextTrack = !item.trackStock;
        onItemChange?.({ ...item, trackStock: nextTrack });
        try {
            const res = await authFetch(`${API_URL}/inventory/${item.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ trackStock: nextTrack }),
            });
            if (!res.ok) throw new Error();
            await syncUpdatedItem(res);
        } catch {
            onItemChange?.(item);
            showMsg(false, 'No se pudo actualizar el control de stock');
        }
    };

    const computedNewBunch = useMemo(() => {
        if (newItem.purchaseMode !== 'BUNCH' || newItem.unit === 'UN') return null;
        const count = Math.max(0, Number(newItem.packCount) || 0);
        const weight = Math.max(0, Number(newItem.packWeight) || 0);
        const price = Math.max(0, Number(newItem.packPrice) || 0);
        const y = Math.max(1, Number(newItem.yieldPct) || 100);
        const kgPerPack = weight / 1000;
        const stock = Math.round(count * kgPerPack * (y / 100) * 1000) / 1000;
        const netCost = kgPerPack > 0 && price > 0 ? Math.round((price / kgPerPack) / (y / 100)) : 0;
        return { stock, netCost };
    }, [newItem]);

    const handleCreate = async () => {
        if (!newItem.name.trim()) return showMsg(false, 'Escribe el nombre del insumo');
        const y = Math.max(1, Number(newItem.yieldPct) || 100);

        let netCost = 0;
        let initialStock = Number(newItem.currentStock) || 0;
        if (computedNewBunch) {
            if (!Number(newItem.packWeight) || Number(newItem.packWeight) <= 0) {
                return showMsg(false, `Ingresa el peso por atado/envase en ${newItem.unit === 'KG' ? 'g' : 'ml'}`);
            }
            netCost = computedNewBunch.netCost;
            initialStock = computedNewBunch.stock;
        } else {
            const rawCost = Number(newItem.purchasePrice) || 0;
            netCost = Math.round(rawCost / (y / 100));
        }

        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory`, {
                method: 'POST',
                body: JSON.stringify({
                    name: newItem.name.trim(),
                    category: newItem.category.trim().toUpperCase() || 'GENERAL',
                    unit: newItem.unit,
                    type: newItem.type,
                    role: newItem.role,
                    costPerUnit: netCost,
                    currentStock: initialStock,
                    minStockThreshold: Number(newItem.minStockThreshold) || 0,
                    targetStock: Number(newItem.targetStock) || 0,
                    trackStock: newItem.trackStock,
                    supplier: newItem.supplier.trim() || null,
                }),
            });
            if (!res.ok) throw new Error('Error al crear');
            setShowCreate(false);
            setNewItem(EMPTY_NEW_ITEM);
            await syncUpdatedItem(res);
            showMsg(true, 'Insumo creado en bodega');
        } catch {
            showMsg(false, 'No se pudo crear el insumo');
        } finally {
            setSaving(false);
        }
    };

    const handleSaveEdit = async () => {
        if (!editItem || !editForm) return;
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${editItem.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    name: editForm.name,
                    category: editForm.category,
                    unit: editForm.unit,
                    type: editForm.type,
                    role: editForm.role,
                    costPerUnit: Number(editForm.costPerUnit) || 0,
                    minStockThreshold: Number(editForm.minStockThreshold) || 0,
                    targetStock: Number(editForm.targetStock) || 0,
                    trackStock: Boolean(editForm.trackStock),
                    supplier: editForm.supplier,
                }),
            });
            if (!res.ok) throw new Error();
            setEditItem(null);
            await syncUpdatedItem(res);
            showMsg(true, 'Insumo actualizado');
        } catch {
            showMsg(false, 'No se pudo guardar');
        } finally {
            setSaving(false);
        }
    };

    const computedRestockBunch = useMemo(() => {
        if (!restockItem || restockForm.mode !== 'BUNCH' || restockItem.unit === 'UN') return null;
        const count = Math.max(0, Number(restockForm.packCount) || 0);
        const weight = Math.max(0, Number(restockForm.packWeight) || 0);
        const price = Math.max(0, Number(restockForm.packPrice) || 0);
        const y = Math.max(1, Number(restockForm.yieldPct) || 100);
        const kgPerPack = weight / 1000;
        const usefulQty = Math.round(count * kgPerPack * (y / 100) * 1000) / 1000;
        const netCost = kgPerPack > 0 && price > 0 ? Math.round((price / kgPerPack) / (y / 100)) : 0;
        return { usefulQty, netCost, count, weight, price };
    }, [restockItem, restockForm]);

    const handleRestock = async () => {
        if (!restockItem) return;
        const y = Math.max(1, Number(restockForm.yieldPct) || 100);
        let usefulQty = 0;
        let netCost = 0;
        let autoNote = '';

        if (computedRestockBunch) {
            if (!computedRestockBunch.count || !computedRestockBunch.weight) {
                return showMsg(false, `Ingresa cantidad y peso por atado/envase`);
            }
            usefulQty = computedRestockBunch.usefulQty;
            netCost = computedRestockBunch.netCost;
            const subUnit = restockItem.unit === 'KG' ? 'g' : 'ml';
            autoNote = `Compra ${computedRestockBunch.count} x ${computedRestockBunch.weight}${subUnit}`;
        } else {
            const rawQty = Number(restockForm.quantity);
            if (!rawQty || rawQty <= 0) return showMsg(false, 'Ingresa una cantidad válida');
            usefulQty = Math.round(rawQty * (y / 100) * 1000) / 1000;
            const rawCost = Number(restockForm.unitCost) || 0;
            netCost = rawCost > 0 ? Math.round(rawCost / (y / 100)) : 0;
            autoNote = y < 100 ? `Compra ${rawQty} ${restockItem.unit} (rend. ${y}%)` : '';
        }

        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${restockItem.id}/restock`, {
                method: 'POST',
                body: JSON.stringify({
                    quantity: usefulQty,
                    unitCost: netCost,
                    note: restockForm.note.trim() || autoNote || undefined,
                }),
            });
            if (!res.ok) throw new Error();
            setRestockItem(null);
            setRestockForm({ mode: 'UNIT', quantity: '', unitCost: '', yieldPct: '100', packCount: '1', packWeight: '', packPrice: '', note: '' });
            await syncUpdatedItem(res);
            showMsg(true, `+${usefulQty} ${restockItem.unit} agregados a ${restockItem.name}`);
        } catch {
            showMsg(false, 'No se pudo registrar la compra');
        } finally {
            setSaving(false);
        }
    };

    const handleAdjust = async () => {
        if (!adjustItem) return;
        const val = Number(adjustStock);
        if (Number.isNaN(val)) return showMsg(false, 'Stock inválido');
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${adjustItem.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    currentStock: val,
                    note: adjustNote.trim() || 'Conteo físico en bodega',
                }),
            });
            if (!res.ok) throw new Error();
            setAdjustItem(null);
            await syncUpdatedItem(res);
            showMsg(true, `Stock de ${adjustItem.name} ajustado a ${val} ${adjustItem.unit}`);
        } catch {
            showMsg(false, 'No se pudo ajustar el stock');
        } finally {
            setSaving(false);
        }
    };

    const handleWaste = async () => {
        if (!wasteItem) return;
        const qty = Number(wasteForm.quantity);
        if (!qty || qty <= 0) return showMsg(false, 'Ingresa cantidad perdida');
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${wasteItem.id}/waste`, {
                method: 'POST',
                body: JSON.stringify({ quantity: qty, reason: wasteForm.reason, note: wasteForm.note.trim() }),
            });
            if (!res.ok) throw new Error();
            const wasteData = await res.json().catch(() => null);
            const targetWaste = wasteItem;
            setWasteItem(null);
            setWasteForm({ quantity: '', reason: 'EXPIRED', note: '' });
            if (typeof wasteData?.newStock === 'number' && onItemChange) {
                onItemChange({ ...targetWaste, currentStock: wasteData.newStock });
            } else {
                await onRefresh();
            }
            showMsg(true, `Merma registrada en ${targetWaste.name}`);
        } catch {
            showMsg(false, 'No se pudo registrar la merma');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (item: InventoryItemRow) => {
        if (!confirm(`¿Eliminar definitivamente "${item.name}"? (Si solo quieres ocultarlo, usa Desactivar)`)) return;
        try {
            const res = await authFetch(`${API_URL}/inventory/${item.id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error();
            setExpandedMoreId(null);
            if (onItemRemove) onItemRemove(item.id);
            else await onRefresh();
            showMsg(true, 'Insumo eliminado');
        } catch {
            showMsg(false, 'No se pudo eliminar (puede estar en uso)');
        }
    };

    const openHistory = async (item: InventoryItemRow) => {
        setHistoryItem(item);
        setPriceHistory(null);
        setLoadingHistory(true);
        try {
            const [mRes, pRes] = await Promise.all([
                authFetch(`${API_URL}/inventory/${item.id}/movements?limit=40`),
                authFetch(`${API_URL}/inventory/${item.id}/price-history?days=30`),
            ]);
            setHistoryRows(mRes.ok ? await mRes.json() : []);
            setPriceHistory(pRes.ok ? await pRes.json() : null);
        } catch {
            setHistoryRows([]);
            setPriceHistory(null);
        } finally {
            setLoadingHistory(false);
        }
    };

    const openUsage = async (item: InventoryItemRow) => {
        setUsageItem(item);
        setUsageData(null);
        setLoadingUsage(true);
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/items/${item.id}/usage`);
            setUsageData(res.ok ? await res.json() : null);
        } catch {
            setUsageData(null);
        } finally {
            setLoadingUsage(false);
        }
    };

    return (
        <div className="space-y-3 sm:space-y-4">
            {feedback && (
                <div className={`px-4 py-3 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${feedback.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                    <span>{feedback.text}</span>
                    <button type="button" onClick={() => setFeedback(null)} className="shrink-0"><X size={16} /></button>
                </div>
            )}

            {/* Buscador + acciones rápidas */}
            <div className="bg-white p-3.5 sm:p-5 rounded-3xl border border-slate-100 shadow-sm space-y-2.5">
                <div className="flex gap-2 items-center">
                    <div className="relative flex-1 min-w-0">
                        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Buscar insumo..."
                            className="w-full pl-10 pr-3 py-2.5 bg-slate-50 rounded-2xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-orange-500/30"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={openCreateModal}
                        className="px-3.5 sm:px-4 py-2.5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md shadow-orange-500/20 shrink-0"
                    >
                        <PlusCircle size={15} />
                        <span>Nuevo</span>
                    </button>
                </div>

                {/* Filtros de estado en 1 línea horizontal */}
                <div className="flex overflow-x-auto no-scrollbar items-center gap-1.5 pb-0.5">
                    <button
                        type="button"
                        onClick={() => setOnlyLow((v) => !v)}
                        className={`shrink-0 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-colors flex items-center gap-1 ${
                            onlyLow ? 'bg-red-50 border-red-200 text-red-600' : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                    >
                        <AlertTriangle size={12} /> Críticos
                    </button>
                    <button
                        type="button"
                        onClick={() => setOnlyTracked((v) => !v)}
                        className={`shrink-0 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-colors flex items-center gap-1 ${
                            onlyTracked ? 'bg-orange-50 border-orange-200 text-orange-600' : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                    >
                        <ShieldCheck size={12} /> Controlados
                    </button>
                    <button
                        type="button"
                        onClick={() => { setShowInactive((v) => !v); setSelectedCategory('TODOS'); }}
                        className={`shrink-0 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-colors flex items-center gap-1 ${
                            showInactive ? 'bg-slate-900 border-slate-900 text-white' : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                    >
                        <EyeOff size={12} /> Inactivos ({inactiveCount})
                    </button>
                </div>

                {/* Categorías en tira horizontal limpia en móvil */}
                <div className="flex overflow-x-auto no-scrollbar gap-1.5 sm:flex-wrap pt-0.5">
                    {categories.map((cat) => (
                        <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCategory(cat)}
                            className={`shrink-0 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-colors ${
                                selectedCategory === cat
                                    ? 'bg-slate-900 text-white'
                                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                        >
                            {cat}
                        </button>
                    ))}
                </div>
            </div>

            {/* Lista ordenada para trabajo diario */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                {filtered.length === 0 ? (
                    <div className="p-10 text-center">
                        <Package className="mx-auto text-slate-300 mb-2" size={32} />
                        <p className="font-black text-slate-700 text-sm">
                            {showInactive ? 'Sin insumos desactivados' : 'No hay insumos con ese filtro'}
                        </p>
                    </div>
                ) : (
                    <div className="divide-y divide-slate-100">
                        {filtered.map((item) => {
                            const isInactive = item.isActive === false;
                            const watched = !isInactive && (item.trackStock || item.minStockThreshold > 0);
                            const isOut = watched && item.currentStock <= 0;
                            const isLow = watched && item.minStockThreshold > 0 && item.currentStock <= item.minStockThreshold;
                            const isAlert = isOut || isLow;
                            const moreOpen = expandedMoreId === item.id;

                            return (
                                <div
                                    key={item.id}
                                    className={`p-3.5 sm:px-5 sm:py-3.5 space-y-2.5 transition-colors ${
                                        isInactive
                                            ? 'bg-slate-50/70 opacity-75'
                                            : isOut
                                              ? 'bg-red-50/75 border-l-4 border-l-red-500'
                                              : isLow
                                                ? 'bg-red-50/35 border-l-4 border-l-red-400'
                                                : 'hover:bg-slate-50/60'
                                    }`}
                                >
                                    {/* Fila 1: Identidad a la izquierda, Stock claro a la derecha */}
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <h3 className={`font-black text-sm sm:text-base leading-tight ${isAlert ? 'text-red-900' : 'text-slate-900'}`}>
                                                    {item.name}
                                                </h3>
                                                <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                                    {item.category}
                                                </span>
                                                {isInactive && (
                                                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-200 text-slate-700">
                                                        Desactivado
                                                    </span>
                                                )}
                                                {isOut && (
                                                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-red-600 text-white">
                                                        Sin stock
                                                    </span>
                                                )}
                                                {!isOut && isLow && (
                                                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-red-100 text-red-700">
                                                        Bajo mínimo
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[11px] font-bold text-slate-500 mt-1">
                                                ${Math.round(item.costPerUnit).toLocaleString('es-CL')} / {item.unit}
                                                {' · '}Mín: {item.minStockThreshold} {item.unit}
                                                {item.supplier ? ` · ${item.supplier}` : ''}
                                            </p>
                                        </div>

                                        <div className="text-right shrink-0">
                                            <p className={`text-lg sm:text-xl font-black italic leading-none ${isAlert ? 'text-red-600' : 'text-slate-900'}`}>
                                                {Number(item.currentStock).toLocaleString('es-CL', { maximumFractionDigits: 2 })}
                                                <span className="text-[10px] font-black not-italic ml-1 uppercase text-slate-500">{item.unit}</span>
                                            </p>
                                        </div>
                                    </div>

                                    {/* Fila 2: Acciones rápidas diarias */}
                                    <div className="flex items-center gap-1.5 sm:gap-2">
                                        {!isInactive ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setRestockItem(item);
                                                    setRestockForm({
                                                        mode: 'UNIT',
                                                        quantity: '',
                                                        unitCost: item.costPerUnit ? String(item.costPerUnit) : '',
                                                        yieldPct: '100',
                                                        packCount: '1',
                                                        packWeight: '',
                                                        packPrice: '',
                                                        note: '',
                                                    });
                                                }}
                                                className="flex-1 sm:flex-none justify-center px-2.5 sm:px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase flex items-center gap-1 shadow-sm"
                                            >
                                                <ArrowUpRight size={14} /> Comprar
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => void toggleActive(item)}
                                                className="flex-1 sm:flex-none justify-center px-2.5 sm:px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase flex items-center gap-1 shadow-sm"
                                            >
                                                <RotateCcw size={13} /> Activar
                                            </button>
                                        )}

                                        {!isInactive && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setAdjustItem(item);
                                                    setAdjustStock(String(item.currentStock));
                                                    setAdjustNote('');
                                                }}
                                                className="flex-1 sm:flex-none justify-center px-2.5 sm:px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-black uppercase flex items-center gap-1"
                                            >
                                                <ClipboardCheck size={13} /> Contar
                                            </button>
                                        )}

                                        {!isInactive && (
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => void toggleActive(item)}
                                                className="px-2.5 sm:px-3 py-2 rounded-xl bg-slate-100 hover:bg-red-50 text-slate-700 hover:text-red-600 text-[11px] font-black uppercase flex items-center gap-1 shrink-0"
                                                title="Desactivar insumo"
                                            >
                                                <Power size={13} />
                                                <span>Desactivar</span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => setExpandedMoreId(moreOpen ? null : item.id)}
                                            className={`p-2 rounded-xl border transition-colors shrink-0 ${
                                                moreOpen ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                            }`}
                                            title="Más opciones"
                                        >
                                            <MoreHorizontal size={16} />
                                        </button>
                                    </div>

                                    {/* Panel secundario colapsado */}
                                    {moreOpen && (
                                        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                                            {!isInactive && (
                                                <button
                                                    type="button"
                                                    onClick={() => void toggleTrack(item)}
                                                    className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase flex items-center gap-1 border ${
                                                        item.trackStock ? 'bg-orange-50 border-orange-200 text-orange-700' : 'bg-slate-50 border-slate-200 text-slate-600'
                                                    }`}
                                                >
                                                    <ShieldCheck size={12} /> {item.trackStock ? 'Controlado ✓' : 'Sin alerta'}
                                                </button>
                                            )}
                                            {!isInactive && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setWasteItem(item);
                                                        setWasteForm({ quantity: '', reason: 'EXPIRED', note: '' });
                                                    }}
                                                    className="px-2.5 py-1.5 rounded-xl bg-amber-50 text-amber-800 text-[10px] font-black uppercase flex items-center gap-1"
                                                >
                                                    <ArrowDownRight size={12} /> Merma
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => openHistory(item)}
                                                className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[10px] font-black uppercase flex items-center gap-1"
                                            >
                                                <History size={12} /> Historial
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => openUsage(item)}
                                                className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[10px] font-black uppercase flex items-center gap-1"
                                            >
                                                <Layers size={12} /> Uso
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditItem(item);
                                                    setEditForm({ ...item });
                                                }}
                                                className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[10px] font-black uppercase flex items-center gap-1"
                                            >
                                                <Pencil size={12} /> Editar
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(item)}
                                                className="px-2.5 py-1.5 rounded-xl bg-red-50 text-red-600 text-[10px] font-black uppercase flex items-center gap-1 ml-auto"
                                            >
                                                <Trash2 size={12} /> Eliminar
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* MODAL NUEVO INSUMO */}
            {showCreate && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                        <div className="flex items-center justify-between">
                            <h2 className="text-xl font-black italic uppercase tracking-tighter text-slate-900">Nuevo insumo</h2>
                            <button type="button" onClick={() => setShowCreate(false)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="sm:col-span-2">
                                <label className="block">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Nombre</span>
                                    <input
                                        value={newItem.name}
                                        onChange={(e) => setNewItem({ ...newItem, name: e.target.value })}
                                        placeholder="Buscar o crear insumo..."
                                        className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200 focus:border-orange-500"
                                    />
                                </label>
                                {existingSuggestions.length > 0 && (
                                    <div className="mt-2 bg-slate-50 border border-slate-200 rounded-2xl p-2 space-y-1 max-h-40 overflow-y-auto">
                                        <p className="px-2 text-[9px] font-black uppercase tracking-widest text-slate-400">
                                            {newItem.name.trim()
                                                ? 'Existentes / desactivados'
                                                : 'Desactivados disponibles'}
                                        </p>
                                        {existingSuggestions.map((m) => (
                                            <div key={m.id} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl hover:bg-white text-xs">
                                                <div className="min-w-0">
                                                    <span className="font-black text-slate-900">{m.name}</span>
                                                    <span className="ml-1.5 text-[10px] font-bold text-slate-500">
                                                        {m.unit} · ${Math.round(m.costPerUnit).toLocaleString('es-CL')}
                                                    </span>
                                                </div>
                                                {m.isActive === false ? (
                                                    <button
                                                        type="button"
                                                        disabled={saving}
                                                        onClick={() => handleReactivate(m)}
                                                        className="px-2.5 py-1 rounded-lg bg-orange-500 text-white text-[10px] font-black uppercase flex items-center gap-1 shrink-0"
                                                    >
                                                        <RotateCcw size={11} /> Usar
                                                    </button>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowCreate(false);
                                                            setEditItem(m);
                                                            setEditForm({ ...m });
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 text-[10px] font-black uppercase shrink-0"
                                                    >
                                                        Editar
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Categoría</span>
                                <input
                                    list="inv-cats"
                                    value={newItem.category}
                                    onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                />
                                <datalist id="inv-cats">
                                    {categories.filter((c) => c !== 'TODOS').map((c) => <option key={c} value={c} />)}
                                </datalist>
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Unidad base</span>
                                <select
                                    value={newItem.unit}
                                    onChange={(e) =>
                                        setNewItem({
                                            ...newItem,
                                            unit: e.target.value,
                                            purchaseMode: e.target.value === 'UN' ? 'UNIT' : newItem.purchaseMode,
                                        })
                                    }
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                >
                                    <option value="KG">Kilogramos (KG)</option>
                                    <option value="LT">Litros (LT)</option>
                                    <option value="UN">Unidades (UN)</option>
                                </select>
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Tipo</span>
                                <select
                                    value={newItem.type}
                                    onChange={(e) => setNewItem({ ...newItem, type: e.target.value })}
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                >
                                    <option value="RAW">Materia prima (RAW)</option>
                                    <option value="PREPARATION">Salsa / Preparación</option>
                                    <option value="RETAIL">Reventa (Bebida)</option>
                                </select>
                            </label>
                            {newItem.unit !== 'UN' && (
                                <div className="block">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Modo de compra</span>
                                    <div className="mt-1 grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                                        <button
                                            type="button"
                                            onClick={() => setNewItem({ ...newItem, purchaseMode: 'UNIT' })}
                                            className={`py-2 rounded-lg text-[10px] font-black uppercase ${newItem.purchaseMode === 'UNIT' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                                        >
                                            Por {newItem.unit}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setNewItem({ ...newItem, purchaseMode: 'BUNCH' })}
                                            className={`py-2 rounded-lg text-[10px] font-black uppercase ${newItem.purchaseMode === 'BUNCH' ? 'bg-white text-orange-600 shadow-sm' : 'text-slate-600'}`}
                                        >
                                            Por atado
                                        </button>
                                    </div>
                                </div>
                            )}

                            {newItem.purchaseMode === 'BUNCH' && newItem.unit !== 'UN' ? (
                                <>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Cantidad atados / envases</span>
                                        <input
                                            type="number"
                                            value={newItem.packCount}
                                            onChange={(e) => setNewItem({ ...newItem, packCount: e.target.value })}
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                                            Peso útil por atado ({newItem.unit === 'KG' ? 'g' : 'ml'})
                                        </span>
                                        <input
                                            type="number"
                                            value={newItem.packWeight}
                                            onChange={(e) => setNewItem({ ...newItem, packWeight: e.target.value })}
                                            placeholder="Ej: 150"
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Precio por atado ($)</span>
                                        <input
                                            type="number"
                                            value={newItem.packPrice}
                                            onChange={(e) => setNewItem({ ...newItem, packPrice: e.target.value })}
                                            placeholder="1000"
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Rendimiento %</span>
                                        <input
                                            type="number"
                                            value={newItem.yieldPct}
                                            onChange={(e) => setNewItem({ ...newItem, yieldPct: e.target.value })}
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    {computedNewBunch && (
                                        <div className="sm:col-span-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-black text-emerald-800 flex justify-between">
                                            <span>Stock inicial: {computedNewBunch.stock} {newItem.unit}</span>
                                            <span>Costo neto: ${computedNewBunch.netCost.toLocaleString('es-CL')} / {newItem.unit}</span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Costo compra ({newItem.unit})</span>
                                        <input
                                            type="number"
                                            value={newItem.purchasePrice}
                                            onChange={(e) => setNewItem({ ...newItem, purchasePrice: e.target.value })}
                                            placeholder="8500"
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Rendimiento %</span>
                                        <input
                                            type="number"
                                            value={newItem.yieldPct}
                                            onChange={(e) => setNewItem({ ...newItem, yieldPct: e.target.value })}
                                            placeholder="100"
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Stock inicial ({newItem.unit})</span>
                                        <input
                                            type="number"
                                            step="0.01"
                                            value={newItem.currentStock}
                                            onChange={(e) => setNewItem({ ...newItem, currentStock: e.target.value })}
                                            placeholder="0"
                                            className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                        />
                                    </label>
                                </>
                            )}
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Stock mínimo</span>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={newItem.minStockThreshold}
                                    onChange={(e) => setNewItem({ ...newItem, minStockThreshold: e.target.value })}
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                />
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Stock ideal</span>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={newItem.targetStock}
                                    onChange={(e) => setNewItem({ ...newItem, targetStock: e.target.value })}
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                />
                            </label>
                            <label className="sm:col-span-2 block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Proveedor</span>
                                <input
                                    value={newItem.supplier}
                                    onChange={(e) => setNewItem({ ...newItem, supplier: e.target.value })}
                                    placeholder="Vega / Pesquera..."
                                    className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm outline-none border border-slate-200"
                                />
                            </label>
                            <label className="sm:col-span-2 flex items-center gap-2 bg-orange-50 p-3 rounded-xl cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={newItem.trackStock}
                                    onChange={(e) => setNewItem({ ...newItem, trackStock: e.target.checked })}
                                />
                                <span className="text-xs font-black text-orange-900">Controlar stock y avisar</span>
                            </label>
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleCreate} className="px-5 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase flex items-center gap-1.5">
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Crear
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL EDITAR */}
            {editItem && editForm && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                        <div className="flex items-center justify-between">
                            <h2 className="text-xl font-black italic uppercase tracking-tighter text-slate-900">Editar insumo</h2>
                            <button type="button" onClick={() => setEditItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="sm:col-span-2 block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Nombre</span>
                                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Categoría</span>
                                <input value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Costo / {editForm.unit}</span>
                                <input type="number" value={editForm.costPerUnit} onChange={(e) => setEditForm({ ...editForm, costPerUnit: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Stock mínimo</span>
                                <input type="number" step="0.1" value={editForm.minStockThreshold} onChange={(e) => setEditForm({ ...editForm, minStockThreshold: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Stock ideal mañana</span>
                                <input type="number" step="0.1" value={editForm.targetStock} onChange={(e) => setEditForm({ ...editForm, targetStock: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                            <label className="sm:col-span-2 block">
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Proveedor</span>
                                <input value={editForm.supplier || ''} onChange={(e) => setEditForm({ ...editForm, supplier: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                        </div>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setEditItem(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleSaveEdit} className="px-5 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase">Guardar</button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL COMPRAR */}
            {restockItem && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-emerald-600">Compra</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{restockItem.name}</h2>
                            </div>
                            <button type="button" onClick={() => setRestockItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>

                        {restockItem.unit !== 'UN' && (
                            <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                                <button
                                    type="button"
                                    onClick={() => setRestockForm({ ...restockForm, mode: 'UNIT' })}
                                    className={`py-2 rounded-lg text-[10px] font-black uppercase ${restockForm.mode === 'UNIT' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                                >
                                    Por {restockItem.unit}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRestockForm({ ...restockForm, mode: 'BUNCH' })}
                                    className={`py-2 rounded-lg text-[10px] font-black uppercase ${restockForm.mode === 'BUNCH' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}
                                >
                                    Por atado / envase
                                </button>
                            </div>
                        )}

                        <div className="space-y-3">
                            {restockForm.mode === 'BUNCH' && restockItem.unit !== 'UN' ? (
                                <>
                                    <div className="grid grid-cols-2 gap-3">
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Cantidad atados</span>
                                            <input
                                                type="number"
                                                value={restockForm.packCount}
                                                onChange={(e) => setRestockForm({ ...restockForm, packCount: e.target.value })}
                                                className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                                            />
                                        </label>
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Peso c/u ({restockItem.unit === 'KG' ? 'g' : 'ml'})</span>
                                            <input
                                                type="number"
                                                value={restockForm.packWeight}
                                                onChange={(e) => setRestockForm({ ...restockForm, packWeight: e.target.value })}
                                                placeholder="150"
                                                className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                                            />
                                        </label>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Precio x atado ($)</span>
                                            <input
                                                type="number"
                                                value={restockForm.packPrice}
                                                onChange={(e) => setRestockForm({ ...restockForm, packPrice: e.target.value })}
                                                placeholder="1000"
                                                className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                                            />
                                        </label>
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Rendimiento %</span>
                                            <input
                                                type="number"
                                                value={restockForm.yieldPct}
                                                onChange={(e) => setRestockForm({ ...restockForm, yieldPct: e.target.value })}
                                                className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                                            />
                                        </label>
                                    </div>
                                    {computedRestockBunch && (
                                        <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-black text-emerald-800 flex justify-between">
                                            <span>Ingresa: +{computedRestockBunch.usefulQty} {restockItem.unit}</span>
                                            <span>Costo: ${computedRestockBunch.netCost.toLocaleString('es-CL')} / {restockItem.unit}</span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <>
                                    <label className="block">
                                        <span className="text-[10px] font-black uppercase text-slate-700">Cantidad comprada ({restockItem.unit})</span>
                                        <input type="number" step="0.01" value={restockForm.quantity} onChange={(e) => setRestockForm({ ...restockForm, quantity: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                                    </label>
                                    <div className="grid grid-cols-2 gap-3">
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Costo x {restockItem.unit}</span>
                                            <input type="number" value={restockForm.unitCost} onChange={(e) => setRestockForm({ ...restockForm, unitCost: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                                        </label>
                                        <label className="block">
                                            <span className="text-[10px] font-black uppercase text-slate-700">Rendimiento %</span>
                                            <input type="number" value={restockForm.yieldPct} onChange={(e) => setRestockForm({ ...restockForm, yieldPct: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                                        </label>
                                    </div>
                                </>
                            )}
                            <label className="block">
                                <span className="text-[10px] font-black uppercase text-slate-700">Nota</span>
                                <input value={restockForm.note} onChange={(e) => setRestockForm({ ...restockForm, note: e.target.value })} placeholder="Factura / Vega" className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                        </div>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setRestockItem(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleRestock} className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black uppercase">Sumar stock</button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL CONTAR */}
            {adjustItem && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-slate-500">Conteo físico</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{adjustItem.name}</h2>
                            </div>
                            <button type="button" onClick={() => setAdjustItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Stock real en bodega ({adjustItem.unit})</span>
                            <input type="number" step="0.01" value={adjustStock} onChange={(e) => setAdjustStock(e.target.value)} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-black text-lg border border-slate-200" />
                        </label>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Motivo / nota</span>
                            <input value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} placeholder="Conteo de apertura / cierre" className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                        </label>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setAdjustItem(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleAdjust} className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase">Guardar conteo</button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL MERMA */}
            {wasteItem && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-amber-600">Registrar merma</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{wasteItem.name}</h2>
                            </div>
                            <button type="button" onClick={() => setWasteItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Cantidad perdida ({wasteItem.unit})</span>
                            <input type="number" step="0.01" value={wasteForm.quantity} onChange={(e) => setWasteForm({ ...wasteForm, quantity: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                        </label>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Motivo</span>
                            <select value={wasteForm.reason} onChange={(e) => setWasteForm({ ...wasteForm, reason: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200">
                                <option value="EXPIRED">Vencido / mal estado</option>
                                <option value="DAMAGED">Dañado</option>
                                <option value="OVERPRODUCTION">Sobreproducción</option>
                                <option value="SPILL">Derrame / accidente</option>
                                <option value="OTHER">Otro</option>
                            </select>
                        </label>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Detalle</span>
                            <input value={wasteForm.note} onChange={(e) => setWasteForm({ ...wasteForm, note: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                        </label>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setWasteItem(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleWaste} className="px-5 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-black uppercase">Descontar merma</button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL DÓNDE SE CONSUME */}
            {usageItem && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 max-h-[88dvh] flex flex-col">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-orange-500">Dónde se consume este insumo</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{usageItem.name}</h2>
                            </div>
                            <button type="button" onClick={() => setUsageItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-4 text-xs">
                            {loadingUsage ? (
                                <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-orange-500" /></div>
                            ) : !usageData ? (
                                <p className="text-slate-500 text-center py-6 font-bold">No se pudo cargar el uso.</p>
                            ) : (
                                <>
                                    <div className="space-y-1.5">
                                        <p className="font-black uppercase text-[10px] text-slate-500">Fichas nuevas ({usageData.v2Products?.length || 0})</p>
                                        {usageData.v2Products?.length ? usageData.v2Products.map((u: any, idx: number) => (
                                            <div key={idx} className="p-3 bg-orange-50/60 border border-orange-100 rounded-2xl flex justify-between items-center">
                                                <div>
                                                    <p className="font-black text-slate-900">{u.productName}</p>
                                                    <p className="text-slate-600">{u.optionName ? `${u.groupName}: ${u.optionName}` : 'Base del plato'}</p>
                                                </div>
                                                <span className="font-black text-orange-600">{u.quantity} {u.unit}</span>
                                            </div>
                                        )) : <p className="text-slate-400 italic">Aún no se usa en ninguna ficha nueva.</p>}
                                    </div>

                                    {usageData.preparations?.length > 0 && (
                                        <div className="space-y-1.5">
                                            <p className="font-black uppercase text-[10px] text-slate-500">Bases / Preparaciones ({usageData.preparations.length})</p>
                                            {usageData.preparations.map((p: any, idx: number) => (
                                                <div key={idx} className="p-3 bg-purple-50/60 border border-purple-100 rounded-2xl flex justify-between items-center">
                                                    <span className="font-black text-slate-900">{p.name}</span>
                                                    <span className="font-bold text-purple-700">{p.quantity} {p.unit} por lote</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {usageData.directModLinks?.length > 0 && (
                                        <div className="space-y-1.5">
                                            <p className="font-black uppercase text-[10px] text-slate-500">Modificadores vinculados ({usageData.directModLinks.length})</p>
                                            {usageData.directModLinks.map((m: any, idx: number) => (
                                                <div key={idx} className="p-3 bg-slate-50 rounded-2xl">
                                                    <p className="font-black text-slate-900">{m.groupName}: {m.optionName}</p>
                                                    {m.products?.length > 0 && <p className="text-slate-600">En: {m.products.join(', ')}</p>}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL HISTORIAL Y PRECIOS POR INSUMO */}
            {historyItem && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-xl p-5 sm:p-6 space-y-4 max-h-[90dvh] flex flex-col">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-slate-500">Historial y precios</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{historyItem.name}</h2>
                            </div>
                            <button type="button" onClick={() => setHistoryItem(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>

                        {loadingHistory ? (
                            <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-orange-500" /></div>
                        ) : (
                            <div className="flex-1 overflow-y-auto space-y-4">
                                {priceHistory && (
                                    <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 space-y-3">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                            <div>
                                                <span className="text-[10px] font-black uppercase text-slate-500">Costo actual</span>
                                                <p className="text-lg font-black text-slate-900">
                                                    ${Math.round(priceHistory.currentCost).toLocaleString('es-CL')} / {historyItem.unit}
                                                </p>
                                            </div>
                                            <span
                                                className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 ${
                                                    priceHistory.changePct > 0
                                                        ? 'bg-red-50 text-red-600'
                                                        : priceHistory.changePct < 0
                                                          ? 'bg-emerald-50 text-emerald-700'
                                                          : 'bg-white text-slate-600'
                                                }`}
                                            >
                                                {priceHistory.changePct > 0 ? <TrendingUp size={14} /> : priceHistory.changePct < 0 ? <TrendingDown size={14} /> : null}
                                                {priceHistory.changePct > 0 ? `+${priceHistory.changePct}%` : `${priceHistory.changePct}%`}
                                            </span>
                                        </div>

                                        {priceHistory.points.length > 0 && (
                                            <div className="h-44 w-full">
                                                <ResponsiveContainer width="100%" height="100%">
                                                    <LineChart data={priceHistory.points} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                                                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                                                        <YAxis
                                                            tick={{ fontSize: 10, fill: '#64748b' }}
                                                            tickFormatter={(v) => `$${Number(v).toLocaleString('es-CL')}`}
                                                            width={60}
                                                        />
                                                        <Tooltip
                                                            formatter={(v: any) => [`$${Number(v).toLocaleString('es-CL')} / ${historyItem.unit}`, 'Precio']}
                                                        />
                                                        <Line
                                                            type="monotone"
                                                            dataKey="unitCost"
                                                            stroke="#f97316"
                                                            strokeWidth={2.5}
                                                            dot={{ r: 4, fill: '#f97316' }}
                                                        />
                                                    </LineChart>
                                                </ResponsiveContainer>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className="space-y-2">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Movimientos ({historyRows.length})</p>
                                    {historyRows.length === 0 ? (
                                        <p className="text-sm text-slate-500 text-center py-6 font-bold">Sin movimientos registrados.</p>
                                    ) : (
                                        historyRows.map((m) => (
                                            <div key={m.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl text-xs">
                                                <div>
                                                    <p className="font-black text-slate-900">{m.reason}</p>
                                                    <p className="text-slate-600 font-semibold">{m.note || m.referenceId || '—'}</p>
                                                    <p className="text-[10px] text-slate-400">
                                                        {new Date(m.createdAt).toLocaleString('es-CL')}
                                                        {Number(m.unitCost) > 0 ? ` · $${Math.round(Number(m.unitCost)).toLocaleString('es-CL')}/${historyItem.unit}` : ''}
                                                    </p>
                                                </div>
                                                <span className={`font-black text-sm ${m.quantity >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                    {m.quantity >= 0 ? `+${m.quantity}` : m.quantity} {historyItem.unit}
                                                </span>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
