'use client';

import { useMemo, useState } from 'react';
import { Check, Plus, Search, Trash2, X } from 'lucide-react';

export type InventoryLite = {
    id: string;
    name: string;
    unit: string;
    costPerUnit?: number;
};

export type ConsumptionRuleItemDraft = {
    inventoryItemId: string;
    name: string;
    quantity: string;
    unit: string;
    invUnit: string;
};

export type OptionConsumptionDraft = {
    mode: 'NONE' | 'ITEMS' | 'SIZE_WEIGHT' | 'MULTIPLIER' | 'LINK_ONLY';
    inventoryItemId?: string;
    weightGrams?: string;
    multiplier?: string;
    items: ConsumptionRuleItemDraft[];
};

export function compatibleUnits(invUnit: string) {
    const u = (invUnit || '').toUpperCase();
    if (u === 'KG') return ['G', 'KG'];
    if (u === 'LT') return ['ML', 'LT'];
    return ['UN'];
}

export function defaultUiUnit(invUnit: string) {
    const u = (invUnit || '').toUpperCase();
    if (u === 'KG') return 'G';
    if (u === 'LT') return 'ML';
    return 'UN';
}

export function draftFromApiRule(
    rule: any,
    inventoryItemId?: string | null,
    role?: string,
): OptionConsumptionDraft {
    if (rule) {
        if (rule.kind === 'SIZE_WEIGHT') {
            return {
                mode: 'SIZE_WEIGHT',
                weightGrams: rule.weightGrams ? String(rule.weightGrams) : '',
                inventoryItemId: inventoryItemId || undefined,
                items: [],
            };
        }
        if (rule.kind === 'MULTIPLIER') {
            return {
                mode: 'MULTIPLIER',
                multiplier: rule.multiplier ? String(rule.multiplier) : '2',
                inventoryItemId: inventoryItemId || undefined,
                items: [],
            };
        }
        if (Array.isArray(rule.items) && rule.items.length > 0) {
            return {
                mode: 'ITEMS',
                inventoryItemId: inventoryItemId || undefined,
                items: rule.items.map((ri: any) => {
                    const invU = (ri.unit || 'UN').toUpperCase();
                    const rawQ = Number(ri.quantity) || 0;
                    let qStr = String(rawQ);
                    let uStr = invU;
                    if (invU === 'KG' && rawQ > 0 && rawQ < 1) {
                        qStr = String(Math.round(rawQ * 1000 * 100) / 100);
                        uStr = 'G';
                    } else if (invU === 'LT' && rawQ > 0 && rawQ < 1) {
                        qStr = String(Math.round(rawQ * 1000 * 100) / 100);
                        uStr = 'ML';
                    }
                    return {
                        inventoryItemId: ri.inventoryItemId,
                        name: ri.name || 'Insumo',
                        quantity: qStr,
                        unit: uStr,
                        invUnit: invU,
                    };
                }),
            };
        }
    }
    if (inventoryItemId && role === 'PROTEIN') {
        return { mode: 'LINK_ONLY', inventoryItemId, items: [] };
    }
    return { mode: 'NONE', inventoryItemId: inventoryItemId || undefined, items: [] };
}

export function toApiRulePayload(draft: OptionConsumptionDraft) {
    if (draft.mode === 'LINK_ONLY') {
        return {
            kind: 'NONE',
            inventoryItemId: draft.inventoryItemId || null,
            items: [],
        };
    }
    if (draft.mode === 'SIZE_WEIGHT') {
        return {
            kind: 'SIZE_WEIGHT',
            weightGrams: Number(draft.weightGrams) || null,
            inventoryItemId: null,
            items: [],
        };
    }
    if (draft.mode === 'MULTIPLIER') {
        return {
            kind: 'MULTIPLIER',
            multiplier: Math.max(0.1, Number(draft.multiplier) || 1),
            inventoryItemId: null,
            items: [],
        };
    }
    if (draft.mode === 'ITEMS' && draft.items.length > 0) {
        return {
            kind: 'OPTION_ITEMS',
            inventoryItemId: draft.items.length === 1 ? draft.items[0].inventoryItemId : null,
            items: draft.items.map((i) => ({
                inventoryItemId: i.inventoryItemId,
                quantity: Number(i.quantity) || 0,
                unit: i.unit,
            })),
        };
    }
    return { kind: 'NONE', inventoryItemId: null, items: [] };
}

export function formatDraftBadge(draft: OptionConsumptionDraft | undefined, inventory: InventoryLite[]): string | null {
    if (!draft || draft.mode === 'NONE') return null;
    if (draft.mode === 'LINK_ONLY') {
        const inv = inventory.find((i) => i.id === draft.inventoryItemId);
        return inv?.name || 'Ligado';
    }
    if (draft.mode === 'SIZE_WEIGHT') {
        return draft.weightGrams ? `${draft.weightGrams}g` : 'Peso';
    }
    if (draft.mode === 'MULTIPLIER') {
        return `×${draft.multiplier || 2}`;
    }
    if (draft.mode === 'ITEMS' && draft.items.length > 0) {
        if (draft.items.length === 1) {
            const it = draft.items[0];
            return `${it.name} ${it.quantity}${it.unit}`;
        }
        return `${draft.items.length} ins.`;
    }
    return null;
}

export function InventorySearchPicker({
    selectedId,
    selectedLabel,
    inventory,
    placeholder = 'Buscar insumo...',
    onSelect,
    onClear,
}: {
    selectedId?: string | null;
    selectedLabel?: string | null;
    inventory: InventoryLite[];
    placeholder?: string;
    onSelect: (item: InventoryLite) => void;
    onClear?: () => void;
}) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);

    const selected = inventory.find((i) => i.id === selectedId);
    const label = selected?.name || selectedLabel || '';

    const matches = useMemo(() => {
        const q = query.trim().toLowerCase();
        return inventory.filter((i) => !q || i.name.toLowerCase().includes(q)).slice(0, 10);
    }, [inventory, query]);

    return (
        <div className="relative">
            {label && !open ? (
                <div className="flex items-center justify-between gap-2 p-2.5 bg-white border border-emerald-200 rounded-xl">
                    <button
                        type="button"
                        onClick={() => {
                            setQuery('');
                            setOpen(true);
                        }}
                        className="flex-1 text-left text-xs font-black text-emerald-800 flex items-center gap-1.5 truncate"
                    >
                        <Check size={13} className="text-emerald-600 shrink-0" />
                        <span className="truncate">{label}</span>
                        {selected?.unit && <span className="text-[10px] text-emerald-600">({selected.unit})</span>}
                    </button>
                    {onClear && (
                        <button
                            type="button"
                            onClick={onClear}
                            className="p-0.5 text-slate-400 hover:text-red-500 shrink-0"
                            title="Quitar vínculo"
                        >
                            <X size={13} />
                        </button>
                    )}
                </div>
            ) : (
                <div className="relative">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                        value={query}
                        onFocus={() => setOpen(true)}
                        onBlur={() => setTimeout(() => setOpen(false), 180)}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setOpen(true);
                        }}
                        placeholder={placeholder}
                        className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-orange-500"
                    />
                </div>
            )}

            {open && matches.length > 0 && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                    {matches.map((inv) => (
                        <button
                            key={inv.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                onSelect(inv);
                                setQuery('');
                                setOpen(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs font-bold text-slate-800 hover:bg-orange-50 flex items-center justify-between"
                        >
                            <span className="flex items-center gap-1.5 truncate">
                                <Plus size={12} className="text-orange-500 shrink-0" /> {inv.name}
                            </span>
                            <span className="text-[10px] font-black text-slate-400 shrink-0">{inv.unit}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export function OptionConsumptionRow({
    optionName,
    role,
    draft,
    inventory,
    onChange,
}: {
    optionName: string;
    role?: string;
    draft: OptionConsumptionDraft;
    inventory: InventoryLite[];
    onChange: (next: OptionConsumptionDraft) => void;
}) {
    const showWeight = role === 'SIZE' || role === 'PORTION';
    const showLink = role === 'PROTEIN';

    return (
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-black text-sm text-slate-900">{optionName || 'Opción'}</span>
                <div className="flex flex-wrap gap-1 bg-white p-1 rounded-xl border border-slate-200">
                    <button
                        type="button"
                        onClick={() => onChange({ ...draft, mode: 'NONE' })}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${draft.mode === 'NONE' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
                    >
                        No resta
                    </button>
                    <button
                        type="button"
                        onClick={() => onChange({ ...draft, mode: 'ITEMS' })}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${draft.mode === 'ITEMS' ? 'bg-orange-500 text-white' : 'text-slate-600'}`}
                    >
                        Resta bodega
                    </button>
                    {showLink && (
                        <button
                            type="button"
                            onClick={() => onChange({ ...draft, mode: 'LINK_ONLY' })}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${draft.mode === 'LINK_ONLY' ? 'bg-orange-500 text-white' : 'text-slate-600'}`}
                        >
                            Proteína ceviche
                        </button>
                    )}
                    {showWeight && (
                        <>
                            <button
                                type="button"
                                onClick={() => onChange({ ...draft, mode: 'SIZE_WEIGHT' })}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${draft.mode === 'SIZE_WEIGHT' ? 'bg-orange-500 text-white' : 'text-slate-600'}`}
                            >
                                Peso (g)
                            </button>
                            <button
                                type="button"
                                onClick={() => onChange({ ...draft, mode: 'MULTIPLIER', multiplier: draft.multiplier || '2' })}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${draft.mode === 'MULTIPLIER' ? 'bg-orange-500 text-white' : 'text-slate-600'}`}
                            >
                                Multiplica (×)
                            </button>
                        </>
                    )}
                </div>
            </div>

            {draft.mode === 'LINK_ONLY' && (
                <InventorySearchPicker
                    selectedId={draft.inventoryItemId}
                    inventory={inventory}
                    placeholder="Buscar proteína en bodega..."
                    onSelect={(inv) => onChange({ ...draft, inventoryItemId: inv.id })}
                    onClear={() => onChange({ ...draft, inventoryItemId: undefined })}
                />
            )}

            {draft.mode === 'SIZE_WEIGHT' && (
                <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-700">Peso del formato:</span>
                    <input
                        type="number"
                        value={draft.weightGrams || ''}
                        onChange={(e) => onChange({ ...draft, weightGrams: e.target.value })}
                        placeholder="500"
                        className="w-24 p-2 bg-white border border-slate-200 rounded-xl font-black text-xs text-center"
                    />
                    <span className="text-xs font-black text-slate-500">g</span>
                </div>
            )}

            {draft.mode === 'MULTIPLIER' && (
                <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-700">Multiplica la receta del plato por:</span>
                    <input
                        type="number"
                        step="0.5"
                        value={draft.multiplier || '2'}
                        onChange={(e) => onChange({ ...draft, multiplier: e.target.value })}
                        className="w-20 p-2 bg-white border border-slate-200 rounded-xl font-black text-xs text-center"
                    />
                    <span className="text-xs font-black text-slate-500">×</span>
                </div>
            )}

            {draft.mode === 'ITEMS' && (
                <div className="space-y-2">
                    {draft.items.map((row, idx) => {
                        const allowed = compatibleUnits(row.invUnit);
                        const safeUnit = allowed.includes(row.unit.toUpperCase()) ? row.unit.toUpperCase() : allowed[0];
                        return (
                            <div key={`${row.inventoryItemId}-${idx}`} className="flex items-center gap-2 bg-white p-2 rounded-xl border border-slate-200">
                                <span className="flex-1 text-xs font-black text-slate-900 truncate">{row.name}</span>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={row.quantity}
                                    onChange={(e) =>
                                        onChange({
                                            ...draft,
                                            items: draft.items.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)),
                                        })
                                    }
                                    className="w-20 p-1.5 bg-slate-50 border border-slate-200 rounded-lg font-black text-xs text-center"
                                />
                                <select
                                    value={safeUnit}
                                    onChange={(e) =>
                                        onChange({
                                            ...draft,
                                            items: draft.items.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r)),
                                        })
                                    }
                                    className="p-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-black"
                                >
                                    {allowed.map((u) => (
                                        <option key={u} value={u}>
                                            {u}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    onClick={() =>
                                        onChange({ ...draft, items: draft.items.filter((_, i) => i !== idx) })
                                    }
                                    className="p-1 text-slate-400 hover:text-red-500"
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        );
                    })}

                    <InventorySearchPicker
                        inventory={inventory}
                        placeholder={draft.items.length === 0 ? 'Buscar insumo en bodega...' : '+ Buscar otro insumo...'}
                        onSelect={(inv) => {
                            if (draft.items.some((x) => x.inventoryItemId === inv.id)) return;
                            onChange({
                                ...draft,
                                items: [
                                    ...draft.items,
                                    {
                                        inventoryItemId: inv.id,
                                        name: inv.name,
                                        quantity: inv.unit === 'UN' ? '1' : '50',
                                        unit: defaultUiUnit(inv.unit),
                                        invUnit: inv.unit,
                                    },
                                ],
                            });
                        }}
                    />
                </div>
            )}
        </div>
    );
}
