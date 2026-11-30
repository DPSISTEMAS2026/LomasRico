'use client';

import { useMemo, useState } from 'react';
import { Check, Factory, Loader2, Pencil, Plus, PlusCircle, Search, Trash2, X } from 'lucide-react';
import { API_URL } from '../../../../../services/api';
import { authFetch } from '../../../../../services/authFetch';
import type { InventoryItemRow } from './StockTab';

type Props = {
    items: InventoryItemRow[];
    onRefresh: () => Promise<void> | void;
};

function compatibleUnits(invUnit: string): string[] {
    const u = (invUnit || 'UN').toUpperCase();
    if (u === 'KG') return ['G', 'KG'];
    if (u === 'LT') return ['ML', 'LT'];
    return ['UN'];
}

function toDisplayRow(rItem: any) {
    const unit = (rItem.ingredient?.unit || 'UN').toUpperCase();
    const rawQty = Number(rItem.quantity) || 0;
    if (unit === 'KG') return { qty: String(Math.round(rawQty * 1000 * 100) / 100), unit: 'G', invUnit: 'KG' };
    if (unit === 'LT') return { qty: String(Math.round(rawQty * 1000 * 100) / 100), unit: 'ML', invUnit: 'LT' };
    return { qty: String(rawQty), unit, invUnit: unit };
}

export default function ProductionTab({ items, onRefresh }: Props) {
    const preparations = useMemo(() => items.filter((i) => i.type === 'PREPARATION'), [items]);
    const rawItems = useMemo(() => items.filter((i) => i.type !== 'PREPARATION'), [items]);

    const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
    const [saving, setSaving] = useState(false);

    const [produceTarget, setProduceTarget] = useState<InventoryItemRow | null>(null);
    const [batches, setBatches] = useState('1');

    const [showNewBase, setShowNewBase] = useState(false);
    const [newBase, setNewBase] = useState({ name: '', unit: 'LT', minStockThreshold: '2', trackStock: true });

    const [editingBase, setEditingBase] = useState<InventoryItemRow | null>(null);
    const [yieldQty, setYieldQty] = useState('1');
    const [formulaRows, setFormulaRows] = useState<{ ingredientId: string; name: string; qty: string; unit: string; invUnit: string }[]>([]);
    const [ingSearch, setIngSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);

    const showMsg = (ok: boolean, text: string) => {
        setFeedback({ ok, text });
        setTimeout(() => setFeedback(null), 4500);
    };

    const openFormulaEditor = (prep: InventoryItemRow) => {
        setEditingBase(prep);
        setYieldQty(String(prep.productionRecipe?.baseWeight || 1));
        const existing = (prep.productionRecipe?.items || []).map((ri: any) => {
            const disp = toDisplayRow(ri);
            return {
                ingredientId: ri.ingredientId,
                name: ri.ingredient?.name || 'Ingrediente',
                qty: disp.qty,
                unit: disp.unit,
                invUnit: disp.invUnit,
            };
        });
        setFormulaRows(existing);
        setIngSearch('');
        setDropdownOpen(false);
    };

    const addIngredientToFormula = (ing: InventoryItemRow) => {
        if (formulaRows.some((r) => r.ingredientId === ing.id)) return;
        const unit = ing.unit === 'KG' ? 'G' : ing.unit === 'LT' ? 'ML' : 'UN';
        setFormulaRows([...formulaRows, { ingredientId: ing.id, name: ing.name, qty: ing.unit === 'UN' ? '1' : '100', unit, invUnit: ing.unit }]);
        setIngSearch('');
        setDropdownOpen(false);
    };

    const saveFormula = async () => {
        if (!editingBase) return;
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${editingBase.id}/formula`, {
                method: 'PUT',
                body: JSON.stringify({
                    baseWeight: Number(yieldQty) || 1,
                    items: formulaRows.map((r) => ({
                        ingredientId: r.ingredientId,
                        quantity: Number(r.qty) || 0,
                        unit: r.unit,
                        role: 'BASE',
                    })),
                }),
            });
            if (!res.ok) throw new Error();
            setEditingBase(null);
            await onRefresh();
            showMsg(true, `Fórmula de ${editingBase.name} guardada`);
        } catch {
            showMsg(false, 'No se pudo guardar');
        } finally {
            setSaving(false);
        }
    };

    const handleProduce = async () => {
        if (!produceTarget) return;
        const n = Math.max(1, Number(batches) || 1);
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory/${produceTarget.id}/produce`, {
                method: 'POST',
                body: JSON.stringify({ batches: n }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.message || 'Error');
            setProduceTarget(null);
            setBatches('1');
            await onRefresh();
            showMsg(true, `+${data.totalProduced} ${produceTarget.unit} de ${produceTarget.name}`);
        } catch (e: any) {
            showMsg(false, e?.message || 'Error al producir');
        } finally {
            setSaving(false);
        }
    };

    const handleCreateBase = async () => {
        if (!newBase.name.trim()) return showMsg(false, 'Ingresa un nombre');
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory`, {
                method: 'POST',
                body: JSON.stringify({
                    name: newBase.name.trim().toUpperCase(),
                    type: 'PREPARATION',
                    unit: newBase.unit,
                    category: 'PREPARACIONES',
                    role: 'BASE',
                    minStockThreshold: Number(newBase.minStockThreshold) || 1,
                    trackStock: newBase.trackStock,
                    currentStock: 0,
                    costPerUnit: 0,
                }),
            });
            if (!res.ok) throw new Error();
            setShowNewBase(false);
            setNewBase({ name: '', unit: 'LT', minStockThreshold: '2', trackStock: true });
            await onRefresh();
            showMsg(true, 'Creada');
        } catch {
            showMsg(false, 'No se pudo crear');
        } finally {
            setSaving(false);
        }
    };

    const matches = rawItems.filter((i) => !ingSearch.trim() || i.name.toLowerCase().includes(ingSearch.toLowerCase()));

    return (
        <div className="space-y-4">
            {feedback && (
                <div className={`px-4 py-3 rounded-2xl text-sm font-bold ${feedback.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                    {feedback.text}
                </div>
            )}

            <div className="flex items-center justify-between">
                <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">Salsas y Preparaciones</h3>
                <button
                    type="button"
                    onClick={() => setShowNewBase(true)}
                    className="px-4 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5"
                >
                    <PlusCircle size={15} /> Nueva salsa / prep.
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {preparations.map((prep) => {
                    const rec = prep.productionRecipe;
                    const batchYield = Number(rec?.baseWeight) || 0;
                    const ingCount = rec?.items?.length || 0;
                    return (
                        <div key={prep.id} className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col justify-between gap-4">
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <h4 className="font-black text-base text-slate-900">{prep.name}</h4>
                                    <div className="text-right">
                                        <p className="text-xl font-black italic text-slate-900">
                                            {Number(prep.currentStock).toLocaleString('es-CL', { maximumFractionDigits: 2 })}
                                            <span className="text-xs font-black ml-1 text-slate-500">{prep.unit}</span>
                                        </p>
                                        <p className="text-[11px] font-bold text-slate-500">
                                            ${Math.round(prep.costPerUnit).toLocaleString('es-CL')}/{prep.unit}
                                        </p>
                                    </div>
                                </div>

                                <div className="mt-3 p-3 bg-slate-50 rounded-2xl text-xs space-y-1">
                                    {ingCount > 0 ? (
                                        <>
                                            <p className="font-black text-slate-800">
                                                Lote: {batchYield || 1} {prep.unit} · {ingCount} ingredientes
                                            </p>
                                            <p className="text-slate-600 line-clamp-2">
                                                {(rec?.items || []).map((i: any) => i.ingredient?.name).filter(Boolean).join(', ')}
                                            </p>
                                        </>
                                    ) : (
                                        <p className="text-slate-500 font-bold">Sin fórmula</p>
                                    )}
                                </div>
                            </div>

                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => openFormulaEditor(prep)}
                                    className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black uppercase flex items-center justify-center gap-1.5"
                                >
                                    <Pencil size={13} /> Fórmula
                                </button>
                                <button
                                    type="button"
                                    disabled={ingCount === 0}
                                    onClick={() => {
                                        setProduceTarget(prep);
                                        setBatches('1');
                                    }}
                                    className="flex-1 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white text-xs font-black uppercase flex items-center justify-center gap-1.5"
                                >
                                    <Factory size={13} /> Producir lote
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>

            {showNewBase && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4">
                        <div className="flex items-center justify-between">
                            <h2 className="text-xl font-black italic uppercase text-slate-900">Nueva salsa / preparación</h2>
                            <button type="button" onClick={() => setShowNewBase(false)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">Nombre</span>
                            <input value={newBase.name} onChange={(e) => setNewBase({ ...newBase, name: e.target.value })} placeholder="Ej: SALSA VERDE" className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="block">
                                <span className="text-[10px] font-black uppercase text-slate-700">Unidad</span>
                                <select value={newBase.unit} onChange={(e) => setNewBase({ ...newBase, unit: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200">
                                    <option value="LT">LT</option>
                                    <option value="KG">KG</option>
                                    <option value="UN">UN</option>
                                </select>
                            </label>
                            <label className="block">
                                <span className="text-[10px] font-black uppercase text-slate-700">Mínimo</span>
                                <input type="number" step="0.5" value={newBase.minStockThreshold} onChange={(e) => setNewBase({ ...newBase, minStockThreshold: e.target.value })} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200" />
                            </label>
                        </div>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setShowNewBase(false)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleCreateBase} className="px-5 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase">Crear</button>
                        </div>
                    </div>
                </div>
            )}

            {editingBase && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] flex flex-col">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-orange-500">Fórmula</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{editingBase.name}</h2>
                            </div>
                            <button type="button" onClick={() => setEditingBase(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>

                        <label className="block bg-slate-50 p-3 rounded-2xl">
                            <span className="text-[10px] font-black uppercase text-slate-700">Rendimiento 1 lote ({editingBase.unit})</span>
                            <input
                                type="number"
                                step="0.1"
                                value={yieldQty}
                                onChange={(e) => setYieldQty(e.target.value)}
                                className="mt-1 w-32 p-2 bg-white rounded-xl font-black text-base border border-slate-200 block"
                            />
                        </label>

                        <div className="flex-1 overflow-y-auto space-y-2">
                            {formulaRows.map((row, idx) => {
                                const allowed = compatibleUnits(row.invUnit);
                                return (
                                    <div key={`${row.ingredientId}-${idx}`} className="flex items-center gap-2 p-2.5 bg-slate-50 rounded-xl">
                                        <span className="flex-1 font-bold text-sm text-slate-800 truncate">{row.name}</span>
                                        <input
                                            type="number"
                                            step="0.1"
                                            value={row.qty}
                                            onChange={(e) => setFormulaRows((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))}
                                            className="w-24 p-2 bg-white border border-slate-200 rounded-lg font-black text-sm text-center"
                                        />
                                        <select
                                            value={allowed.includes(row.unit) ? row.unit : allowed[0]}
                                            onChange={(e) => setFormulaRows((prev) => prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r)))}
                                            className="p-2 bg-white border border-slate-200 rounded-lg text-xs font-black"
                                        >
                                            {allowed.map((u) => <option key={u} value={u}>{u}</option>)}
                                        </select>
                                        <button type="button" onClick={() => setFormulaRows((prev) => prev.filter((_, i) => i !== idx))} className="p-1.5 text-slate-400 hover:text-red-500">
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                );
                            })}

                            <div className="relative pt-2">
                                <Search size={14} className="absolute left-3 top-5 text-slate-400" />
                                <input
                                    value={ingSearch}
                                    onFocus={() => setDropdownOpen(true)}
                                    onChange={(e) => {
                                        setIngSearch(e.target.value);
                                        setDropdownOpen(true);
                                    }}
                                    placeholder="Elegir ingrediente..."
                                    className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm outline-none focus:border-orange-500"
                                />
                                {dropdownOpen && matches.length > 0 && (
                                    <div className="mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-44 overflow-y-auto">
                                        {matches.slice(0, 15).map((ing) => (
                                            <button
                                                key={ing.id}
                                                type="button"
                                                onClick={() => addIngredientToFormula(ing)}
                                                className="w-full text-left px-3 py-2 text-sm font-bold text-slate-700 hover:bg-orange-50 flex items-center justify-between"
                                            >
                                                <span className="flex items-center gap-2"><Plus size={12} className="text-orange-500" /> {ing.name}</span>
                                                <span className="text-[10px] font-black text-slate-400">{ing.unit}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                            <button type="button" onClick={() => setEditingBase(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={saveFormula} className="px-5 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase flex items-center gap-1.5">
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Guardar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {produceTarget && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-black uppercase text-orange-500">Producir lote</p>
                                <h2 className="text-xl font-black italic uppercase text-slate-900">{produceTarget.name}</h2>
                            </div>
                            <button type="button" onClick={() => setProduceTarget(null)} className="p-2 rounded-xl hover:bg-slate-100"><X size={18} /></button>
                        </div>
                        <label className="block">
                            <span className="text-[10px] font-black uppercase text-slate-700">
                                Lotes ({produceTarget.productionRecipe?.baseWeight || 1} {produceTarget.unit} c/u)
                            </span>
                            <input type="number" min={1} value={batches} onChange={(e) => setBatches(e.target.value)} className="mt-1 w-full p-3 bg-slate-50 rounded-xl font-black text-lg border border-slate-200" />
                        </label>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setProduceTarget(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                            <button type="button" disabled={saving} onClick={handleProduce} className="px-5 py-2.5 rounded-xl bg-orange-500 text-white text-xs font-black uppercase">Confirmar</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
