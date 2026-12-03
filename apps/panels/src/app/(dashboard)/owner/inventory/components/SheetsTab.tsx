'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ArrowLeft,
    CheckCircle2,
    ChefHat,
    Loader2,
    Plus,
    PlusCircle,
    Save,
    Search,
    Trash2,
    X,
} from 'lucide-react';
import { API_URL } from '../../../../../services/api';
import { authFetch } from '../../../../../services/authFetch';
import type { InventoryItemRow } from './StockTab';
import {
    InventorySearchPicker,
    OptionConsumptionRow,
    draftFromApiRule,
    toApiRulePayload,
    type OptionConsumptionDraft,
} from '../../modifiers/OptionConsumptionEditor';

type SheetSummary = {
    id: string;
    name: string;
    category: string;
    price: number;
    hasBaseRule: boolean;
    usesCevicheRule?: boolean;
    baseItemsCount: number;
    baseWeightGrams: number | null;
    baseCost: number;
    totalOptions: number;
    configuredOptions: number;
    status: 'READY' | 'PARTIAL' | 'EMPTY';
};

type EditableItem = {
    inventoryItemId: string;
    name: string;
    quantity: string;
    unit: string; // G | KG | ML | LT | UN
    unitCost: number; // costo por KG/LT/UN
    invUnit: string; // unidad real en bodega
    role: string;
};

type Props = {
    inventory: InventoryItemRow[];
    onInventoryRefresh: () => Promise<void> | void;
    initialProductId?: string | null;
};

function toEditableItems(items: any[]): EditableItem[] {
    return (items || []).map((i) => {
        const invUnit = (i.unit || 'UN').toUpperCase();
        const rawQty = Number(i.quantity) || 0;
        let quantity = String(rawQty);
        let unit = invUnit;
        if (invUnit === 'KG' && rawQty > 0 && rawQty < 1) {
            quantity = String(Math.round(rawQty * 1000 * 100) / 100);
            unit = 'G';
        } else if (invUnit === 'LT' && rawQty > 0 && rawQty < 1) {
            quantity = String(Math.round(rawQty * 1000 * 100) / 100);
            unit = 'ML';
        }
        return {
            inventoryItemId: i.inventoryItemId,
            name: i.name,
            quantity,
            unit,
            unitCost: Number(i.unitCost) || 0,
            invUnit,
            role: i.role || 'BASE',
        };
    });
}

function defaultUnitForItem(item: InventoryItemRow) {
    if (item.unit === 'KG') return 'G';
    if (item.unit === 'LT') return 'ML';
    return 'UN';
}

function compatibleUnits(invUnit: string) {
    const u = (invUnit || '').toUpperCase();
    if (u === 'KG') return ['G', 'KG'];
    if (u === 'LT') return ['ML', 'LT'];
    return ['UN'];
}

function toBaseQty(qty: number, uiUnit: string, invUnit: string) {
    const u = uiUnit.toUpperCase();
    const inv = invUnit.toUpperCase();
    if (inv === 'KG' && u === 'G') return qty / 1000;
    if (inv === 'LT' && u === 'ML') return qty / 1000;
    return qty;
}

function formatScaledQty(baseQty: number, invUnit: string) {
    const inv = invUnit.toUpperCase();
    if (inv === 'KG' && baseQty < 1) return `${Math.round(baseQty * 1000 * 10) / 10} g`;
    if (inv === 'LT' && baseQty < 1) return `${Math.round(baseQty * 1000 * 10) / 10} ml`;
    return `${Math.round(baseQty * 100) / 100} ${inv}`;
}

function cevicheProteinGrams(weightGrams: number): number {
    if (weightGrams >= 900) return 360;
    if (weightGrams >= 700) return 280;
    if (weightGrams >= 450) return 180;
    if (weightGrams >= 300) return 140;
    return 100;
}

function inferUnitMultiplierFromLabel(name: string): string {
    const text = String(name || '').trim().toLowerCase();
    if (!text) return '';
    if (/media\s+docena|1\/2\s*docena/.test(text)) return '6';
    if (/\bdocena\b/.test(text)) return '12';
    const multMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×)\b|\b(?:x|×)\s*(\d+(?:[.,]\d+)?)/);
    if (multMatch) {
        const raw = (multMatch[1] || multMatch[2] || '').replace(',', '.');
        const val = Number(raw);
        if (Number.isFinite(val) && val > 0) return String(val);
    }
    const unitMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:un|u\b|unidades?|piezas?|pzs?)/);
    if (unitMatch) {
        const val = Number(unitMatch[1].replace(',', '.'));
        if (Number.isFinite(val) && val > 0) return String(val);
    }
    if (/\b(unidad|unitario|individual|normal)\b/.test(text)) return '1';
    return '';
}

export default function SheetsTab({ inventory, onInventoryRefresh, initialProductId }: Props) {
    const [sheets, setSheets] = useState<SheetSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('TODAS');
    const [onlyWithRecipe, setOnlyWithRecipe] = useState(false);

    // Producto abierto
    const [activeSheet, setActiveSheet] = useState<any | null>(null);
    const [loadingSheet, setLoadingSheet] = useState(false);
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

    // Opciones / Salsas / Extras (colapsable)
    const [showExtraMods, setShowExtraMods] = useState(false);
    const [extraDrafts, setExtraDrafts] = useState<Record<string, OptionConsumptionDraft>>({});

    // Receta base: por unidad (1 UN) o por peso (gramos)
    const [baseMode, setBaseMode] = useState<'UNIT' | 'WEIGHT'>('UNIT');
    const [usesCevicheRule, setUsesCevicheRule] = useState(false);
    const [baseWeightGrams, setBaseWeightGrams] = useState('');
    const [baseProteinGrams, setBaseProteinGrams] = useState('');
    const [baseItems, setBaseItems] = useState<EditableItem[]>([]);
    const [baseSearch, setBaseSearch] = useState('');
    const [baseSearchOpen, setBaseSearchOpen] = useState(false);

    // Pesos (modo WEIGHT) o multiplicadores (modo UNIT) por formato
    const [formatInputs, setFormatInputs] = useState<Record<string, string>>({});
    const [unitMultipliers, setUnitMultipliers] = useState<Record<string, string>>({});

    // Crear insumo rápido inline
    const [showQuickCreate, setShowQuickCreate] = useState(false);
    const [quickNewName, setQuickNewName] = useState('');
    const [quickNewUnit, setQuickNewUnit] = useState('KG');
    const [quickNewCost, setQuickNewCost] = useState('');

    const loadSheets = useCallback(async () => {
        setLoading(true);
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/sheets`);
            if (res.ok) setSheets(await res.json());
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadSheets();
    }, [loadSheets]);

    const hydrateSheet = (data: any) => {
        setActiveSheet(data);
        const hasProteinGrp = (data.modifierGroups || []).some((g: any) => g.role === 'PROTEIN');
        const nextCeviche = hasProteinGrp && Boolean(data.usesCevicheRule);
        setUsesCevicheRule(nextCeviche);
        setBaseWeightGrams(data.baseRule?.weightGrams ? String(data.baseRule.weightGrams) : '');
        setBaseProteinGrams(data.baseRule?.proteinGrams ? String(data.baseRule.proteinGrams) : '');
        setBaseItems(toEditableItems(data.baseRule?.items || []));

        const inputs: Record<string, string> = {};
        const mults: Record<string, string> = {};
        let hasWeightFormat = false;
        for (const g of data.modifierGroups || []) {
            if (g.role !== 'SIZE' && g.role !== 'PORTION') continue;
            for (const o of g.options || []) {
                if (o.rule?.kind === 'SIZE_WEIGHT' && o.rule?.weightGrams) {
                    inputs[o.id] = String(o.rule.weightGrams);
                    hasWeightFormat = true;
                } else if (o.inferredWeightGrams && Number(o.inferredWeightGrams) >= 50) {
                    inputs[o.id] = String(o.inferredWeightGrams);
                    hasWeightFormat = true;
                } else {
                    inputs[o.id] = '';
                }

                if (o.rule?.kind === 'MULTIPLIER' && o.rule?.multiplier) {
                    mults[o.id] = String(o.rule.multiplier);
                } else {
                    mults[o.id] = inferUnitMultiplierFromLabel(o.name);
                }
            }
        }
        setFormatInputs(inputs);
        setUnitMultipliers(mults);

        const hasSavedWeight = Boolean(data.baseRule?.weightGrams && Number(data.baseRule.weightGrams) > 0);
        const hasSavedProteinOnly = Boolean(data.baseRule && !hasSavedWeight && Number(data.baseRule.proteinGrams) > 0);
        const isWeightMode = !hasSavedProteinOnly && (
            hasSavedWeight
            || hasWeightFormat
            || Boolean(data.product?.isCevicheCategory)
        );
        setBaseMode(isWeightMode ? 'WEIGHT' : 'UNIT');

        const drafts: Record<string, OptionConsumptionDraft> = {};
        for (const g of data.modifierGroups || []) {
            for (const o of g.options || []) {
                drafts[o.id] = draftFromApiRule(o.rule, o.inventoryItemId, g.role);
            }
        }
        setExtraDrafts(drafts);
    };

    const openProductSheet = useCallback(async (productId: string) => {
        setLoadingSheet(true);
        setFeedback(null);
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/sheets/${productId}`);
            if (!res.ok) throw new Error();
            hydrateSheet(await res.json());
        } catch {
            setFeedback({ ok: false, text: 'No se pudo abrir la receta del producto' });
        } finally {
            setLoadingSheet(false);
        }
    }, []);

    useEffect(() => {
        if (initialProductId) {
            void openProductSheet(initialProductId);
        }
    }, [initialProductId, openProductSheet]);

    const saveBaseRule = async () => {
        if (!activeSheet) return;
        setSaving(true);
        try {
            const isWeight = baseMode === 'WEIGHT';
            const unitProtG = !isWeight && baseProteinGrams ? Number(baseProteinGrams) : null;
            const res = await authFetch(`${API_URL}/inventory-v2/sheets/${activeSheet.product.id}/base`, {
                method: 'PUT',
                body: JSON.stringify({
                    kind: (isWeight && usesCevicheRule) || (unitProtG && unitProtG > 0) ? 'BASE_CEVICHE' : 'BASE',
                    weightGrams: isWeight ? (Number(baseWeightGrams) || 1000) : null,
                    proteinGrams: unitProtG && unitProtG > 0 ? unitProtG : null,
                    items: baseItems.map((i) => ({
                        inventoryItemId: i.inventoryItemId,
                        quantity: Number(i.quantity) || 0,
                        unit: i.unit,
                        role: i.role,
                        omitIfNoVeggies: false,
                    })),
                }),
            });
            if (!res.ok) throw new Error();
            let latestSheet = await res.json();

            // En modo Unidad, persistir multiplicadores de formatos (ej: 1/2 Docena -> x6) que hayan sido detectados o editados
            if (!isWeight) {
                const formatOpts = (activeSheet.modifierGroups || [])
                    .filter((g: any) => g.role === 'SIZE' || g.role === 'PORTION')
                    .flatMap((g: any) => g.options || []);
                const toSave = formatOpts.filter((o: any) => {
                    const mVal = Number(unitMultipliers[o.id]);
                    if (!Number.isFinite(mVal) || mVal <= 0) return false;
                    const prevMult = o.rule?.kind === 'MULTIPLIER' ? Number(o.rule.multiplier) : null;
                    return prevMult !== mVal;
                });
                if (toSave.length > 0) {
                    const results = await Promise.all(
                        toSave.map((o: any) =>
                            authFetch(`${API_URL}/inventory-v2/sheets/${activeSheet.product.id}/option/${o.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({
                                    kind: 'MULTIPLIER',
                                    multiplier: Number(unitMultipliers[o.id]),
                                    items: [],
                                }),
                            }),
                        ),
                    );
                    const lastOk = [...results].reverse().find((r) => r.ok);
                    if (lastOk) latestSheet = await lastOk.json();
                }
            }

            hydrateSheet(latestSheet);
            await loadSheets();
            setFeedback({ ok: true, text: 'Receta guardada' });
        } catch {
            setFeedback({ ok: false, text: 'Error al guardar la receta' });
        } finally {
            setSaving(false);
        }
    };

    const handleSaveUnitFormat = async (optionId: string) => {
        if (!activeSheet) return;
        const mult = Number(unitMultipliers[optionId]);
        if (!Number.isFinite(mult) || mult <= 0) {
            setFeedback({ ok: false, text: 'Ingresa una cantidad de unidades válida' });
            return;
        }
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/sheets/${activeSheet.product.id}/option/${optionId}`, {
                method: 'PUT',
                body: JSON.stringify({ kind: 'MULTIPLIER', multiplier: mult, items: [] }),
            });
            if (!res.ok) throw new Error();
            hydrateSheet(await res.json());
            await loadSheets();
            setFeedback({ ok: true, text: 'Formato guardado' });
        } catch {
            setFeedback({ ok: false, text: 'No se pudo guardar el formato' });
        } finally {
            setSaving(false);
        }
    };

    const handleSaveExtraOption = async (optionId: string) => {
        const draft = extraDrafts[optionId];
        if (!activeSheet || !draft) return;
        setSaving(true);
        try {
            const payload = toApiRulePayload(draft);
            const res = await authFetch(`${API_URL}/inventory-v2/modifier-option/${optionId}/rule`, {
                method: 'PUT',
                body: JSON.stringify(payload),
            });
            if (!res.ok) throw new Error();
            await openProductSheet(activeSheet.product.id);
            await loadSheets();
            setFeedback({ ok: true, text: 'Opción guardada' });
        } catch {
            setFeedback({ ok: false, text: 'No se pudo guardar la opción' });
        } finally {
            setSaving(false);
        }
    };

    const handleLinkOption = async (optionId: string, inventoryItemId: string) => {
        if (!activeSheet) return;
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory-v2/modifier-option/${optionId}/link`, {
                method: 'PUT',
                body: JSON.stringify({ inventoryItemId: inventoryItemId || null }),
            });
            if (!res.ok) throw new Error();
            await openProductSheet(activeSheet.product.id);
            setFeedback({ ok: true, text: 'Modificador vinculado a bodega' });
        } catch {
            setFeedback({ ok: false, text: 'No se pudo vincular el modificador' });
        } finally {
            setSaving(false);
        }
    };

    const handleQuickCreateItem = async () => {
        if (!quickNewName.trim()) return;
        setSaving(true);
        try {
            const res = await authFetch(`${API_URL}/inventory`, {
                method: 'POST',
                body: JSON.stringify({
                    name: quickNewName.trim(),
                    unit: quickNewUnit,
                    costPerUnit: Number(quickNewCost) || 0,
                    category: 'GENERAL',
                    type: 'RAW',
                    trackStock: true,
                    minStockThreshold: 2,
                }),
            });
            if (!res.ok) throw new Error();
            const created: InventoryItemRow = await res.json();
            await onInventoryRefresh();

            setBaseItems((p) => [
                ...p,
                {
                    inventoryItemId: created.id,
                    name: created.name,
                    quantity: created.unit === 'UN' ? '1' : '100',
                    unit: defaultUnitForItem(created),
                    unitCost: created.costPerUnit || 0,
                    invUnit: created.unit,
                    role: created.role || 'BASE',
                },
            ]);
            setShowQuickCreate(false);
            setQuickNewName('');
            setQuickNewCost('');
        } catch {
            setFeedback({ ok: false, text: 'No se pudo crear el insumo' });
        } finally {
            setSaving(false);
        }
    };

    const categories = useMemo(() => {
        const set = new Set<string>(['TODAS']);
        for (const s of sheets) set.add(s.category);
        return [...set];
    }, [sheets]);

    const filteredSheets = useMemo(() => {
        const q = search.trim().toLowerCase();
        return sheets.filter((s) => {
            if (category !== 'TODAS' && s.category !== category) return false;
            if (onlyWithRecipe && !s.hasBaseRule) return false;
            if (q && !s.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [sheets, category, onlyWithRecipe, search]);

    if (loadingSheet) {
        return <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-orange-500" size={36} /></div>;
    }

    // ─── DETALLE DEL PRODUCTO (RECETA + TRASPOLACIÓN A FORMATOS) ─────────
    if (activeSheet) {
        const qBase = baseSearch.trim().toLowerCase();
        const baseMatches = inventory.filter((i) => !qBase || i.name.toLowerCase().includes(qBase));
        // Modificadores de Formato/Tamaño, Proteínas y Otros (Salsas/Sabores/Extras)
        const formatGroups = (activeSheet.modifierGroups || []).filter(
            (g: any) => g.role === 'SIZE' || g.role === 'PORTION',
        );
        const proteinGroups = (activeSheet.modifierGroups || []).filter(
            (g: any) => g.role === 'PROTEIN',
        );
        const extraGroups = (activeSheet.modifierGroups || []).filter(
            (g: any) => g.role !== 'SIZE' && g.role !== 'PORTION' && g.role !== 'PROTEIN',
        );

        const baseWeightNum = Number(baseWeightGrams) || 0;
        const baseTotalCost = baseItems.reduce((sum, i) => {
            const bQty = toBaseQty(Number(i.quantity) || 0, i.unit, i.invUnit);
            return sum + bQty * (i.unitCost || 0);
        }, 0);

        return (
            <div className="space-y-5">
                {feedback && (
                    <div className={`px-4 py-3 rounded-2xl text-sm font-bold flex items-center justify-between ${feedback.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                        <span>{feedback.text}</span>
                        <button type="button" onClick={() => setFeedback(null)}><X size={16} /></button>
                    </div>
                )}

                <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <button
                            type="button"
                            onClick={() => setActiveSheet(null)}
                            className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800"
                        >
                            <ArrowLeft size={18} />
                        </button>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-orange-500">
                                {activeSheet.product.category}
                            </p>
                            <h2 className="text-2xl font-black italic uppercase tracking-tighter text-slate-900">
                                {activeSheet.product.name}
                            </h2>
                        </div>
                    </div>
                </div>

                {/* 1. RECETA DEL PRODUCTO */}
                <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">
                                Receta base
                            </h3>
                            <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBaseMode('UNIT');
                                        setUsesCevicheRule(false);
                                    }}
                                    className={`px-3 py-1 rounded-lg text-[11px] font-black uppercase transition-colors ${
                                        baseMode === 'UNIT' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    Por unidad
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBaseMode('WEIGHT');
                                        if (!baseWeightGrams) setBaseWeightGrams('1000');
                                    }}
                                    className={`px-3 py-1 rounded-lg text-[11px] font-black uppercase transition-colors ${
                                        baseMode === 'WEIGHT' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    Por peso (g)
                                </button>
                            </div>
                            {baseMode === 'WEIGHT' && proteinGroups.length > 0 && (
                                <label className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={usesCevicheRule}
                                        onChange={(e) => setUsesCevicheRule(e.target.checked)}
                                        className="w-4 h-4 accent-orange-500 rounded"
                                    />
                                    <span className="text-[11px] font-black text-slate-800">
                                        Proteínas por tamaño
                                    </span>
                                </label>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            {baseMode === 'UNIT' ? (
                                <>
                                    <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-black uppercase">
                                        Para 1 unidad
                                    </span>
                                    {proteinGroups.length > 0 && (
                                        <label className="flex items-center gap-2 text-xs font-black text-orange-700">
                                            Proteína (g):
                                            <input
                                                type="number"
                                                min="0"
                                                value={baseProteinGrams}
                                                onChange={(e) => setBaseProteinGrams(e.target.value)}
                                                placeholder="Ej: 45"
                                                className="w-20 p-2 bg-orange-50/70 border border-orange-200 rounded-xl font-black text-sm text-center text-slate-900"
                                            />
                                        </label>
                                    )}
                                </>
                            ) : (
                                <label className="flex items-center gap-2 text-xs font-black text-slate-700">
                                    Peso base (g):
                                    <input
                                        type="number"
                                        value={baseWeightGrams}
                                        onChange={(e) => setBaseWeightGrams(e.target.value)}
                                        placeholder="1000"
                                        className="w-24 p-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-sm text-center"
                                    />
                                </label>
                            )}
                            {baseTotalCost > 0 && (
                                <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-black">
                                    {baseMode === 'UNIT' ? 'Costo unidad' : 'Costo base'}: ${Math.round(baseTotalCost).toLocaleString('es-CL')}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="space-y-2">
                        {baseItems.length === 0 ? (
                            <p className="text-sm font-bold text-slate-400 bg-slate-50 p-4 rounded-2xl text-center">
                                Sin ingredientes
                            </p>
                        ) : (
                            baseItems.map((row, idx) => {
                                const allowedUnits = compatibleUnits(row.invUnit);
                                const safeUnit = allowedUnits.includes(row.unit.toUpperCase()) ? row.unit.toUpperCase() : allowedUnits[0];
                                const rowCost = toBaseQty(Number(row.quantity) || 0, safeUnit, row.invUnit) * (row.unitCost || 0);
                                return (
                                    <div key={`${row.inventoryItemId}-${idx}`} className="flex flex-wrap items-center gap-2 p-2.5 bg-slate-50 rounded-2xl">
                                        <span className="flex-1 min-w-[140px] font-bold text-sm text-slate-900">{row.name}</span>
                                        <input
                                            type="number"
                                            step="0.1"
                                            value={row.quantity}
                                            onChange={(e) => setBaseItems((p) => p.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))}
                                            className="w-24 p-2 bg-white border border-slate-200 rounded-xl font-black text-sm text-center"
                                        />
                                        <select
                                            value={safeUnit}
                                            onChange={(e) => setBaseItems((p) => p.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r)))}
                                            className="p-2 bg-white border border-slate-200 rounded-xl text-xs font-black"
                                        >
                                            {allowedUnits.map((u) => (
                                                <option key={u} value={u}>{u}</option>
                                            ))}
                                        </select>
                                        <span className="w-20 text-right text-xs font-bold text-slate-500">
                                            ${Math.round(rowCost).toLocaleString('es-CL')}
                                        </span>
                                        <button type="button" onClick={() => setBaseItems((p) => p.filter((_, i) => i !== idx))} className="p-1.5 text-slate-400 hover:text-red-500">
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        <div className="relative flex-1 min-w-[220px]">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                                value={baseSearch}
                                onFocus={() => setBaseSearchOpen(true)}
                                onBlur={() => setTimeout(() => setBaseSearchOpen(false), 180)}
                                onChange={(e) => {
                                    setBaseSearch(e.target.value);
                                    setBaseSearchOpen(true);
                                }}
                                placeholder="Agregar ingrediente..."
                                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-sm outline-none focus:border-orange-500"
                            />
                            {baseSearchOpen && baseMatches.length > 0 && (
                                <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-56 overflow-y-auto">
                                    {baseMatches.slice(0, 12).map((inv) => (
                                        <button
                                            key={inv.id}
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => {
                                                setBaseItems((p) => [
                                                    ...p,
                                                    {
                                                        inventoryItemId: inv.id,
                                                        name: inv.name,
                                                        quantity: inv.unit === 'UN' ? '1' : '100',
                                                        unit: defaultUnitForItem(inv),
                                                        unitCost: inv.costPerUnit || 0,
                                                        invUnit: inv.unit,
                                                        role: inv.role || 'BASE',
                                                    },
                                                ]);
                                                setBaseSearch('');
                                                setBaseSearchOpen(false);
                                            }}
                                            className="w-full text-left px-3 py-2 text-sm font-bold text-slate-700 hover:bg-orange-50 flex items-center justify-between gap-2"
                                        >
                                            <span className="flex items-center gap-2"><Plus size={12} className="text-orange-500" /> {inv.name}</span>
                                            <span className="text-[11px] font-black text-slate-400">{inv.unit} · ${Math.round(inv.costPerUnit || 0).toLocaleString('es-CL')}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowQuickCreate(true)}
                            className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black uppercase flex items-center gap-1"
                        >
                            <PlusCircle size={14} /> Crear insumo
                        </button>
                        <button
                            type="button"
                            disabled={saving}
                            onClick={saveBaseRule}
                            className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-black uppercase flex items-center gap-1.5"
                        >
                            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar receta
                        </button>
                    </div>
                </div>

                {/* 2. FORMATOS / TAMAÑOS */}
                {formatGroups.length > 0 && (
                    <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-4">
                        <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">
                            Formatos / Tamaños
                        </h3>

                        {formatGroups.map((g: any) => (
                            <div key={g.id} className="space-y-3">
                                <p className="text-[10px] font-black uppercase tracking-widest text-orange-500">{g.displayName}</p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {g.options.map((opt: any) => {
                                        if (baseMode === 'UNIT') {
                                            const multStr = unitMultipliers[opt.id] ?? '';
                                            const multVal = Number(multStr) || 0;
                                            const savedMult = opt.rule?.kind === 'MULTIPLIER' ? Number(opt.rule.multiplier) : null;
                                            const isDirty = multVal > 0 && savedMult !== multVal;
                                            const scaledCost = baseItems.length > 0 && multVal > 0 ? Math.round(baseTotalCost * multVal) : 0;
                                            const showBaseRows = baseItems.length > 0 && multVal > 0;

                                            return (
                                                <div key={opt.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div>
                                                            <p className="font-black text-base text-slate-900">{opt.name}</p>
                                                            <p className="text-[11px] font-bold text-slate-500">
                                                                Venta: ${Number(opt.effectivePrice || 0).toLocaleString('es-CL')}
                                                                {scaledCost > 0 && (
                                                                    <span className="text-emerald-700 ml-2">
                                                                        · Costo: ${scaledCost.toLocaleString('es-CL')}
                                                                    </span>
                                                                )}
                                                            </p>
                                                        </div>

                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                            <span className="text-xs font-black text-slate-500">×</span>
                                                            <input
                                                                type="number"
                                                                step="1"
                                                                min="0.1"
                                                                value={multStr}
                                                                onChange={(e) => setUnitMultipliers((p) => ({ ...p, [opt.id]: e.target.value }))}
                                                                placeholder="1"
                                                                className="w-16 p-1.5 bg-white border border-slate-200 rounded-xl font-black text-xs text-center"
                                                            />
                                                            <span className="text-[10px] font-black uppercase text-slate-500">un</span>
                                                            {isDirty && (
                                                                <button
                                                                    type="button"
                                                                    disabled={saving}
                                                                    onClick={() => void handleSaveUnitFormat(opt.id)}
                                                                    className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10px] font-black uppercase"
                                                                >
                                                                    Guardar
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {showBaseRows && (
                                                        <div className="bg-white rounded-xl p-2.5 border border-slate-100 space-y-1 text-xs">
                                                            {baseItems.map((bi, i) => {
                                                                const scaledBaseQty = toBaseQty(Number(bi.quantity) || 0, bi.unit, bi.invUnit) * multVal;
                                                                return (
                                                                    <div key={i} className="flex justify-between text-slate-700">
                                                                        <span>{bi.name}</span>
                                                                        <span className="font-black text-slate-900">
                                                                            {formatScaledQty(scaledBaseQty, bi.invUnit)}
                                                                        </span>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        }

                                        const gramsVal = Number(formatInputs[opt.id]) || 0;
                                        const scale = baseWeightNum > 0 && gramsVal > 0 ? gramsVal / baseWeightNum : 1;
                                        const scaledCost = baseItems.length > 0 && baseWeightNum > 0 ? Math.round(baseTotalCost * scale) : 0;
                                        const showProteinRow = proteinGroups.length > 0 && usesCevicheRule && gramsVal > 0;
                                        const showBaseRows = baseItems.length > 0 && baseWeightNum > 0 && gramsVal > 0;

                                        const protGrams = showProteinRow ? cevicheProteinGrams(gramsVal) : 0;
                                        const seenProt = new Set<string>();
                                        const protBreakdowns = showProteinRow
                                            ? proteinGroups
                                                .flatMap((pg: any) => pg.options || [])
                                                .map((po: any) => {
                                                    const inv = po.inventoryItemId ? inventory.find((x) => x.id === po.inventoryItemId) : null;
                                                    if (!inv || inv.unit !== 'KG' || !(Number(inv.costPerUnit) > 0)) return null;
                                                    if (seenProt.has(po.name)) return null;
                                                    seenProt.add(po.name);
                                                    const protCost = Math.round((protGrams / 1000) * Number(inv.costPerUnit));
                                                    return { name: po.name, protCost, totalCost: scaledCost + protCost };
                                                })
                                                .filter(Boolean)
                                                .sort((a: any, b: any) => a.totalCost - b.totalCost) as { name: string; protCost: number; totalCost: number }[]
                                            : [];
                                        const minTotalCost = protBreakdowns.length > 0 ? protBreakdowns[0].totalCost : scaledCost;
                                        const maxTotalCost = protBreakdowns.length > 0 ? protBreakdowns[protBreakdowns.length - 1].totalCost : scaledCost;

                                        return (
                                            <div key={opt.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div>
                                                        <p className="font-black text-base text-slate-900">{opt.name}</p>
                                                        <p className="text-[11px] font-bold text-slate-500">
                                                            Venta: ${Number(opt.effectivePrice || 0).toLocaleString('es-CL')}
                                                            {protBreakdowns.length > 0 ? (
                                                                <span className="text-emerald-700 ml-2 font-black">
                                                                    · Costo total: ${minTotalCost.toLocaleString('es-CL')}
                                                                    {maxTotalCost !== minTotalCost ? ` – $${maxTotalCost.toLocaleString('es-CL')}` : ''}
                                                                </span>
                                                            ) : scaledCost > 0 ? (
                                                                <span className="text-emerald-700 ml-2">
                                                                    · Costo base: ${scaledCost.toLocaleString('es-CL')}
                                                                </span>
                                                            ) : null}
                                                        </p>
                                                    </div>

                                                    {gramsVal > 0 && (
                                                        <span className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-black uppercase text-slate-700 shrink-0">
                                                            {gramsVal.toLocaleString('es-CL')} g
                                                        </span>
                                                    )}
                                                </div>

                                                {(showProteinRow || showBaseRows) && (
                                                    <div className="bg-white rounded-xl p-2.5 border border-slate-100 space-y-1 text-xs">
                                                        {showProteinRow && (
                                                            <div className={`space-y-1 ${showBaseRows ? 'pb-1.5 mb-1.5 border-b border-orange-100' : ''}`}>
                                                                <div className="flex justify-between text-orange-700">
                                                                    <span className="font-bold">Proteína ({protGrams} g)</span>
                                                                    <span className="font-black">
                                                                        {protBreakdowns.length > 0
                                                                            ? `$${protBreakdowns[0].protCost.toLocaleString('es-CL')} – $${protBreakdowns[protBreakdowns.length - 1].protCost.toLocaleString('es-CL')}`
                                                                            : `${protGrams} g`}
                                                                    </span>
                                                                </div>
                                                                {protBreakdowns.length > 0 && (
                                                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                                                        {protBreakdowns.map((pb) => (
                                                                            <span
                                                                                key={pb.name}
                                                                                className="px-2 py-0.5 rounded-lg bg-orange-50 text-orange-800 text-[10px] font-bold"
                                                                                title={`Proteína $${pb.protCost.toLocaleString('es-CL')} + Base $${scaledCost.toLocaleString('es-CL')}`}
                                                                            >
                                                                                {pb.name}: <strong>${pb.totalCost.toLocaleString('es-CL')}</strong>
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                        {showBaseRows && (
                                                            <>
                                                                {baseItems.map((bi, i) => {
                                                                    const scaledBaseQty = toBaseQty(Number(bi.quantity) || 0, bi.unit, bi.invUnit) * scale;
                                                                    return (
                                                                        <div key={i} className="flex justify-between text-slate-700">
                                                                            <span>{bi.name}</span>
                                                                            <span className="font-black text-slate-900">
                                                                                {formatScaledQty(scaledBaseQty, bi.invUnit)}
                                                                            </span>
                                                                        </div>
                                                                    );
                                                                })}
                                                                {scaledCost > 0 && (
                                                                    <div className="flex justify-between text-[11px] font-black text-slate-500 pt-1 mt-1 border-t border-slate-100">
                                                                        <span>Subtotal base</span>
                                                                        <span>${scaledCost.toLocaleString('es-CL')}</span>
                                                                    </div>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* 3. PROTEÍNAS LIGADAS A BODEGA */}
                {proteinGroups.length > 0 && (
                    <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3">
                        <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">
                            Proteínas ligadas a bodega
                        </h3>
                        {proteinGroups.map((g: any) => (
                            <div key={g.id} className="space-y-2">
                                <p className="text-[10px] font-black uppercase tracking-widest text-orange-500">{g.displayName}</p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {g.options.map((opt: any) => (
                                        <div key={opt.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-1.5">
                                            <span className="font-black text-sm text-slate-900 block">{opt.name}</span>
                                            <InventorySearchPicker
                                                selectedId={opt.inventoryItemId}
                                                selectedLabel={opt.inventoryItemName}
                                                inventory={inventory}
                                                placeholder="Buscar proteína en bodega..."
                                                onSelect={(inv) => void handleLinkOption(opt.id, inv.id)}
                                                onClear={() => void handleLinkOption(opt.id, '')}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* 4. SALSAS, SABORES Y EXTRAS (COLAPSABLE) */}
                {extraGroups.length > 0 && (
                    <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3">
                        <button
                            type="button"
                            onClick={() => setShowExtraMods((v) => !v)}
                            className="w-full flex items-center justify-between text-left"
                        >
                            <h3 className="text-lg font-black italic uppercase tracking-tighter text-slate-900">
                                Salsas, sabores y extras ({extraGroups.reduce((s: number, g: any) => s + (g.options?.length || 0), 0)})
                            </h3>
                            <span className="px-3 py-1 rounded-xl bg-slate-100 text-[10px] font-black uppercase text-slate-700">
                                {showExtraMods ? 'Ocultar' : 'Configurar'}
                            </span>
                        </button>
                        {showExtraMods && (
                            <div className="space-y-4 pt-2">
                                {extraGroups.map((g: any) => (
                                    <div key={g.id} className="space-y-2">
                                        <p className="text-[10px] font-black uppercase tracking-widest text-orange-500">{g.displayName}</p>
                                        <div className="space-y-2">
                                            {g.options.map((opt: any) => {
                                                const draft = extraDrafts[opt.id] || { mode: 'NONE', items: [] };
                                                return (
                                                    <div key={opt.id} className="space-y-1.5">
                                                        <OptionConsumptionRow
                                                            optionName={opt.name}
                                                            role={g.role}
                                                            draft={draft}
                                                            inventory={inventory}
                                                            onChange={(next) => setExtraDrafts((p) => ({ ...p, [opt.id]: next }))}
                                                        />
                                                        <div className="flex justify-end">
                                                            <button
                                                                type="button"
                                                                disabled={saving}
                                                                onClick={() => void handleSaveExtraOption(opt.id)}
                                                                className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-black uppercase"
                                                            >
                                                                Guardar opción
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* MODAL CREACIÓN RÁPIDA DE INSUMO */}
                {showQuickCreate && (
                    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
                        <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6 space-y-4">
                            <h3 className="text-lg font-black italic uppercase text-slate-900">Crear insumo rápido</h3>
                            <input
                                value={quickNewName}
                                onChange={(e) => setQuickNewName(e.target.value)}
                                placeholder="Nombre del insumo"
                                className="w-full p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                            />
                            <div className="grid grid-cols-2 gap-2">
                                <select value={quickNewUnit} onChange={(e) => setQuickNewUnit(e.target.value)} className="p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200">
                                    <option value="KG">KG</option>
                                    <option value="LT">LT</option>
                                    <option value="UN">UN</option>
                                </select>
                                <input
                                    type="number"
                                    value={quickNewCost}
                                    onChange={(e) => setQuickNewCost(e.target.value)}
                                    placeholder="Costo $"
                                    className="p-3 bg-slate-50 rounded-xl font-bold text-sm border border-slate-200"
                                />
                            </div>
                            <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setShowQuickCreate(false)} className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-black uppercase">Cancelar</button>
                                <button type="button" onClick={handleQuickCreateItem} className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-black uppercase">Crear y agregar</button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // ─── CATÁLOGO DE PRODUCTOS PARA ELEGIR RECETAS ─────────────────────
    if (loading) {
        return <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-orange-500" size={32} /></div>;
    }

    return (
        <div className="space-y-4">
            <div className="bg-white p-4 rounded-3xl border border-slate-100 shadow-sm space-y-3">
                <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                    <div className="relative flex-1">
                        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Buscar producto del catálogo..."
                            className="w-full pl-11 pr-4 py-3 bg-slate-50 rounded-2xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-orange-500/30"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => setOnlyWithRecipe((v) => !v)}
                        className={`px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest border ${
                            onlyWithRecipe ? 'bg-orange-50 border-orange-200 text-orange-700' : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                    >
                        {onlyWithRecipe ? 'Mostrando solo con receta' : 'Ver solo con receta'}
                    </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                    {categories.map((c) => (
                        <button
                            key={c}
                            type="button"
                            onClick={() => setCategory(c)}
                            className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase ${
                                category === c ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                            }`}
                        >
                            {c}
                        </button>
                    ))}
                </div>
            </div>

            <div className="bg-white rounded-3xl border border-slate-100 shadow-sm divide-y divide-slate-100 overflow-hidden">
                {filteredSheets.map((s) => (
                    <button
                        key={s.id}
                        type="button"
                        onClick={() => openProductSheet(s.id)}
                        className="w-full text-left px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3"
                    >
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                    {s.category}
                                </span>
                                <span className="font-black text-sm text-slate-900 truncate">{s.name}</span>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            {s.hasBaseRule ? (
                                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase flex items-center gap-1">
                                    <CheckCircle2 size={12} /> Receta ({s.baseItemsCount})
                                </span>
                            ) : (
                                <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 text-[10px] font-black uppercase flex items-center gap-1">
                                    <ChefHat size={12} /> Sin receta
                                </span>
                            )}
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
}
