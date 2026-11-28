'use client';

import { useState, useEffect, useMemo } from 'react';
import { X, Check, ChefHat, Minus, ShoppingBag, Plus, ChevronRight, ChevronLeft, Loader2, Info, Search } from 'lucide-react';
import { Product, ModifierGroup, ModifierOption } from '../../types';
import { useCart } from '../../context/CartContext';
import { useTableSession } from '../../context/TableSessionContext';
import { canEnlargeBySize, channelOffersSizeUpgrade, cleanModifierLabel, computeDishUnitPrice, filterModifiersForChannel, findSizeModifierGroup, formatOptionPrice, isSuggestionRole, nextSizeUpgrade, normalizeDrinkModifiers, optionShowsFinalPrice, packLineLabel, resolveModifierRole } from '@lomasrico/shared-types';

/** MULTI con cupo ≥2: se puede repetir opción (+/−). Proteínas y formatos/porciones no. */
function allowsOptionQuantities(group: {
    type?: string;
    maxSelections?: number;
    groupName?: string;
    displayName?: string;
    role?: string | null;
    priceIsFinal?: boolean | null;
}) {
    if (group.type !== 'MULTI_SELECT') return false;
    if (Number(group.maxSelections) < 2) return false;
    if (group.priceIsFinal) return false;
    const role = resolveModifierRole(group.groupName, group.displayName, group.role);
    if (role === 'PROTEIN' || role === 'PORTION' || role === 'SIZE') return false;
    const label = `${group.groupName || ''} ${group.displayName || ''}`.toLowerCase();
    if (/prote[ií]n/.test(label)) return false;
    return true;
}

function countOption(ids: string[], optionId: string) {
    return ids.reduce((n, id) => n + (id === optionId ? 1 : 0), 0);
}

function isPlainUnitOption(option?: { name?: string; priceAdjustment?: number }) {
    return !!option && /^unidad$/i.test(option.name || '') && Number(option.priceAdjustment || 0) === 0;
}

function collapseSingleRepeat(groups: { selectedOptions: { id: string; name: string; price: number }[] }[]) {
    let repeated = 1;
    for (const group of groups) {
        const opts = group.selectedOptions || [];
        if (opts.length < 2) continue;
        const id = opts[0].id;
        if (!opts.every((o) => o.id === id)) continue;
        repeated = Math.max(repeated, opts.length);
        group.selectedOptions = [opts[0]];
    }
    return repeated;
}

function summarizeSelectedIds(ids: string[]) {
    const order: string[] = [];
    const counts = new Map<string, number>();
    for (const id of ids) {
        if (!counts.has(id)) order.push(id);
        counts.set(id, (counts.get(id) || 0) + 1);
    }
    return order.map((id) => ({ id, qty: counts.get(id) || 0 }));
}

interface CevicheBuilderModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: Product;
    availableProteins?: { id: string; name: string }[];
    availableVeggies?: { id: string; name: string }[];
    onConfirm?: (item: any) => void;
    onGoToCart?: () => void;
    startInSuccess?: boolean;
}

export const CevicheBuilderModal = ({
    isOpen,
    onClose,
    product,
    availableProteins = [],
    availableVeggies = [],
    onConfirm,
    onGoToCart,
    startInSuccess = false,
}: CevicheBuilderModalProps) => {
    const cartContext = useCart();
    const { session: tableSession } = useTableSession();
    
    // UI State
    const [step, setStep] = useState(0);
    const [isSuccess, setIsSuccess] = useState(false);
    useEffect(() => {
        if (!isSuccess) return;
    }, [isSuccess]);
    const [isAdding, setIsAdding] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [quantity, setQuantity] = useState(1);

    // Selections State (Map: groupId -> selected Option IDs)
    const [selections, setSelections] = useState<Record<string, string[]>>({});
    
    // Upsell state
    const [originalFormatoId, setOriginalFormatoId] = useState<string | null>(null);

    const modifiers = useMemo(() => {
        const channel = tableSession ? 'salon' : 'web';
        const scoped = { ...product, modifiers: filterModifiersForChannel(product.modifiers, channel) };
        return normalizeDrinkModifiers(scoped) as ModifierGroup[];
    }, [product, tableSession]);
    const hasDynamicModifiers = modifiers.length > 0;

    /**
     * Split modifiers into:
     *  - mainSteps: full-screen step (required OR multi-option groups)
     *  - quickToggles: optional single-option groups shown in summary (e.g. "Agrandar a 500g")
     */
    const { mainSteps, quickToggles } = useMemo(() => {
        if (!hasDynamicModifiers) return { mainSteps: [], quickToggles: [] };

        const main: ModifierGroup[] = [];
        const quick: ModifierGroup[] = [];

        modifiers.forEach(group => {
            if (isSuggestionRole(group.role, group.groupName, group.displayName)) {
                main.push(group);
                return;
            }
            const isOptional = group.minSelections === 0;
            const hasFewOptions = group.options.length <= 1;
            
            if (isOptional && hasFewOptions) {
                quick.push(group);
            } else {
                main.push(group);
            }
        });

        return { mainSteps: main, quickToggles: quick };
    }, [modifiers, hasDynamicModifiers, tableSession]);

    const totalSteps = mainSteps.length; // summary is the step after all main steps
    
    // Setup initial selections based on defaults
    useEffect(() => {
        if (isOpen) {
            setIsSuccess(!!startInSuccess);
            setSearchQuery('');
            setQuantity(1);
            if (startInSuccess) return;
            
            if (hasDynamicModifiers) {
                setStep(0);
                const initial: Record<string, string[]> = {};
                modifiers.forEach(group => {
                    const max = Number(group.maxSelections) || 0;
                    const limit = group.type === 'SINGLE_SELECT' ? 1 : max > 0 ? max : Infinity;
                    const defaults = group.options
                        .filter(opt => opt.isDefault && opt.available !== false)
                        .map(opt => opt.id)
                        .slice(0, limit);
                    initial[group.groupId] = defaults;
                });
                setSelections(initial);
            }
        }
    }, [product, isOpen, hasDynamicModifiers, modifiers, mainSteps, quickToggles, tableSession, startInSuccess]);

    // Reset search when step changes
    useEffect(() => {
        setSearchQuery('');
    }, [step]);

    // Logic helpers
    const currentModifier = hasDynamicModifiers && step < totalSteps
        ? mainSteps[step] 
        : null;

    const isLastStep = step === totalSteps; // summary step

    const filteredOptions = useMemo(() => {
        if (!currentModifier) return [];
        if (!searchQuery.trim()) return currentModifier.options;
        
        const query = searchQuery.toLowerCase().trim();
        return currentModifier.options.filter((opt: any) => 
            opt.name.toLowerCase().includes(query)
        );
    }, [currentModifier, searchQuery]);

    if (!isOpen) return null;

    // Base price
    const basePrice = Number(product.price);

    // Price Calculation
    const finalPrice = hasDynamicModifiers
        ? computeDishUnitPrice(
            basePrice,
            (product.modifiers || []).map((group) => ({
                priceIsFinal: group.priceIsFinal,
                options: (selections[group.groupId] || [])
                    .map((optId) => group.options.find((o) => o.id === optId))
                    .filter((o): o is ModifierOption => !!o),
            })),
        )
        : basePrice;
    const dynamicModifiersTotal = finalPrice - basePrice;
    const packOption = modifiers.reduce<{ name: string } | null>((found, group) => {
        if (found || !group.priceIsFinal) return found;
        const id = (selections[group.groupId] || [])[0];
        const opt = group.options.find((o) => o.id === id);
        return opt ? { name: opt.name } : found;
    }, null);

    const toggleOption = (groupId: string, optionId: string, type: 'SINGLE_SELECT' | 'MULTI_SELECT', max: number) => {
        setSelections(prev => {
            const current = prev[groupId] || [];
            if (type === 'SINGLE_SELECT') {
                if (current.includes(optionId)) {
                    const group = modifiers.find(g => g.groupId === groupId);
                    if (group && group.minSelections > 0) return prev;
                    return { ...prev, [groupId]: [] };
                }
                return { ...prev, [groupId]: [optionId] };
            } else {
                if (current.includes(optionId)) {
                    return { ...prev, [groupId]: current.filter(id => id !== optionId) };
                } else {
                    if (current.length < max) {
                        return { ...prev, [groupId]: [...current, optionId] };
                    }
                    return prev;
                }
            }
        });
    };

    /** Cupos por opción (permite repetir el mismo roll/sabor/etc.). */
    const setOptionQuantity = (groupId: string, optionId: string, nextQty: number, max: number) => {
        const group = product.modifiers?.find((m) => m.groupId === groupId);
        const opt = group?.options.find((o) => o.id === optionId);
        const plainUnit = isPlainUnitOption(opt);
        const currentIds = selections[groupId] || [];
        const otherIds = currentIds.filter((id) => id !== optionId);
        const cappedNow = Math.max(0, Math.min(Math.floor(nextQty), max - otherIds.length));
        if (plainUnit) setQuantity(Math.max(1, cappedNow || 1));
        setSelections((prev) => {
            const current = prev[groupId] || [];
            const others = current.filter((id) => id !== optionId);
            const capped = Math.max(0, Math.min(Math.floor(nextQty), max - others.length));
            const next = plainUnit
                ? (capped > 0 ? [...others, optionId] : others)
                : [...others, ...Array.from({ length: capped }, () => optionId)];
            // #region agent log
            fetch('http://127.0.0.1:7828/ingest/0cf486ac-6acc-4365-b51d-aafc32d937ed',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'88a466'},body:JSON.stringify({sessionId:'88a466',runId:'qty-multi',hypothesisId:'Q1',location:'CevicheBuilderModal.tsx:setOptionQuantity',message:'option qty change',data:{groupId,optionId,nextQty,capped,total:next.length,max,plainUnit},timestamp:Date.now()})}).catch(()=>{});
            // #endregion
            return { ...prev, [groupId]: next };
        });
    };

    // Validation
    const canProceed = () => {
        if (!currentModifier) return true;
        const currentCount = (selections[currentModifier.groupId] || []).length;
        return currentCount >= currentModifier.minSelections;
    };

    // Navigation Logic
    const handleNext = () => {
        if (!hasDynamicModifiers) return;
        
        if (step < totalSteps) {
            if (!canProceed()) {
                alert(`Por favor selecciona al menos ${currentModifier!.minSelections} opción(es) de ${currentModifier!.displayName}`);
                return;
            }
            
            const leaving = currentModifier;
            if (leaving && resolveModifierRole(leaving.groupName, leaving.displayName, leaving.role) === 'SIZE') {
                const choice = selections[leaving.groupId]?.[0] || null;
                setOriginalFormatoId(choice);
            }
            
            setStep(step + 1);
        } else {
            handleAddToCart();
        }
    };

    const handleBack = () => {
        if (step > 0) setStep(step - 1);
    };

    const handleAddToCart = async () => {
        setIsAdding(true);
        
        // Transform dynamic selections into CartItem format
        const dynamicSelections = hasDynamicModifiers 
            ? product.modifiers!.map(group => ({
                groupId: group.groupId,
                groupName: cleanModifierLabel(group.displayName || group.groupName),
                selectedOptions: (selections[group.groupId] || []).map(optId => {
                    const opt = group.options.find(o => o.id === optId);
                    return { id: optId, name: opt?.name || optId, price: Number(opt?.priceAdjustment || 0) };
                }),
                priceIsFinal: group.priceIsFinal === true,
            }))
            : [];

        const repeated = collapseSingleRepeat(dynamicSelections);
        const unitPrice = repeated > 1
            ? computeDishUnitPrice(
                basePrice,
                dynamicSelections.map((g) => ({ priceIsFinal: g.priceIsFinal, options: g.selectedOptions })),
            )
            : finalPrice;
        const lineQty = Math.max(quantity, repeated);

        const itemData = {
            productId: product.id,
            variantId: 'default',
            name: product.name,
            price: unitPrice,
            quantity: lineQty,
            modifiers: {
                selectedProteins: [],
                selectedProteinNames: [],
                removedIngredients: [],
                dynamicSelections,
            },
            totalModifierPrice: dynamicModifiersTotal,
            imageUrl: product.imageUrl,
            maxQuantity: product.maxQuantity
        };

        try {
            if (onConfirm) {
                onConfirm(itemData);
            } else {
                cartContext.addToCart(itemData);
            }
            setIsSuccess(true);
        } catch (e) {
            console.error(e);
        } finally {
            setIsAdding(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center">
            {/* Backdrop */}
            <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity animate-in fade-in" onClick={onClose} />

            {/* Modal Content */}
            <div className="relative w-full max-w-xl bg-white rounded-t-[2.5rem] sm:rounded-[3rem] shadow-2xl overflow-hidden animate-in slide-in-from-bottom duration-500 max-h-[90vh] flex flex-col">
                
                {/* Header */}
                <header className="p-6 md:p-8 flex items-center justify-between shrink-0 relative z-10">
                    <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-orange-500 text-white flex items-center justify-center font-black italic shadow-lg shadow-orange-500/20 rotate-3 animate-pulse">
                            R
                        </div>
                        <div>
                            <h2 className="text-xl md:text-2xl font-black italic tracking-tighter uppercase leading-none text-slate-900">
                                {isSuccess ? '¡LISTO PARA DISFRUTAR!' : 'PERSONALIZA TU'}
                            </h2>
                            <p className="text-orange-500 font-bold uppercase text-[10px] md:text-xs tracking-widest mt-1">
                                {isSuccess ? 'Agregado al Carrito' : product.name}
                            </p>
                        </div>
                    </div>
                    <button onClick={onClose} className="w-10 h-10 rounded-full border border-slate-100 flex items-center justify-center text-slate-900 hover:bg-slate-50 transition-all">
                        <X size={20} />
                    </button>
                </header>

                <div className="flex-1 overflow-y-auto px-6 md:px-8 pb-32">
                    {isSuccess ? (
                        <div className="py-12 text-center animate-in zoom-in duration-300">
                            <div className="w-24 h-24 bg-green-500 text-white rounded-full flex items-center justify-center mx-auto mb-8 shadow-2xl shadow-green-500/30">
                                <Check size={48} strokeWidth={3} />
                            </div>
                            <h3 className="text-3xl font-black italic tracking-tighter uppercase text-slate-900 mb-4">
                                ¡Agregado con éxito!
                            </h3>
                            <p className="text-slate-900 font-bold uppercase text-xs tracking-widest mb-10 max-w-xs mx-auto">
                                {startInSuccess ? 'El producto se agregó al carrito.' : 'Tu selección personalizada ha sido guardada en el carrito.'}
                            </p>
                            <div className="flex flex-col gap-4">
                                <button 
                                    onClick={onClose}
                                    className="bg-[#f2642e] text-white w-full py-5 rounded-[2rem] font-black uppercase text-sm tracking-widest shadow-xl shadow-orange-500/25 flex items-center justify-center gap-3 hover:bg-orange-600 transition-all active:scale-95"
                                >
                                    Seguir Comprando
                                </button>
                                <button 
                                    onClick={onGoToCart}
                                    className="bg-white text-slate-900 border-2 border-slate-100 w-full py-4 rounded-[2rem] font-black uppercase text-xs tracking-widest flex items-center justify-center gap-2 hover:border-slate-300 hover:text-[#f2642e] transition-all"
                                >
                                    <ShoppingBag size={16} />
                                    Ver mi Pedido
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-8 animate-in fade-in slide-in-from-right-4 duration-500" key={step}>
                            
                            {/* Step Indicator */}
                            {totalSteps > 0 && (
                                <div className="flex items-center gap-2">
                                    {Array.from({ length: totalSteps + 1 }).map((_, i) => (
                                        <div 
                                            key={i} 
                                            className={`h-1.5 rounded-full transition-all duration-500 ${
                                                i < step ? 'bg-orange-500 w-8' : 
                                                i === step ? 'bg-orange-500 w-12' : 'bg-slate-100 w-4'
                                            }`} 
                                        />
                                    ))}
                                </div>
                            )}

                            {/* Main Content */}
                            {currentModifier ? (
                                /* ── MODIFIER STEP ── */
                                <div className="space-y-6">
                                    <div className="relative">
                                        <div className="w-10 h-[2px] bg-orange-500 mb-2" />
                                        <h3 className="text-2xl font-black italic tracking-tighter uppercase text-slate-900">
                                            {currentModifier.displayName}
                                        </h3>
                                        <div className="flex items-center gap-2 mt-1">
                                            <Info size={12} className="text-orange-400" />
                                            <p className="text-slate-900 font-bold uppercase text-[9px] tracking-[0.2em] italic">
                                                {currentModifier.type === 'SINGLE_SELECT'
                                                    ? (currentModifier.minSelections || 0) > 0
                                                        ? 'Elige 1 de la lista'
                                                        : 'Opcional · toca de nuevo para quitar' 
                                                    : allowsOptionQuantities(currentModifier)
                                                        ? `Cupos ${(selections[currentModifier.groupId] || []).length}/${currentModifier.maxSelections}${currentModifier.minSelections > 0 ? ` · mínimo ${currentModifier.minSelections}` : ''} · puedes repetir`
                                                        : currentModifier.minSelections > 0 
                                                        ? `Selecciona de ${currentModifier.minSelections} a ${currentModifier.maxSelections}`
                                                        : `Selecciona hasta ${currentModifier.maxSelections} (opcional)`
                                                }
                                            </p>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 gap-3">
                                        {/* Search Input */}
                                        {currentModifier.options.length > 5 && (
                                            <div className="relative mb-2">
                                                <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-slate-900">
                                                    <Search size={14} />
                                                </div>
                                                <input
                                                    type="text"
                                                    placeholder={`Buscar en ${currentModifier.displayName.toLowerCase()}...`}
                                                    value={searchQuery}
                                                    onChange={(e) => setSearchQuery(e.target.value)}
                                                    className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl py-3 pl-11 pr-4 text-xs font-bold text-slate-900 outline-none focus:border-orange-200 transition-all placeholder:text-slate-700"
                                                />
                                                {searchQuery && (
                                                    <button 
                                                        onClick={() => setSearchQuery('')}
                                                        className="absolute inset-y-0 right-4 flex items-center text-slate-900 hover:text-orange-500"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        )}

                                        {filteredOptions.length > 0 ? (
                                            filteredOptions.map((option) => {
                                                const selectedIds = selections[currentModifier.groupId] || [];
                                                const storedQty = countOption(selectedIds, option.id);
                                                const plainUnit = isPlainUnitOption(option);
                                                const qty = plainUnit && storedQty > 0 ? quantity : storedQty;
                                                const isSelected = qty > 0;
                                                const isUnavailable = option.available === false;
                                                const useQty = allowsOptionQuantities(currentModifier);
                                                const others = selectedIds.filter((id) => id !== option.id).length;
                                                const canAdd = !isUnavailable && (plainUnit
                                                    ? qty < currentModifier.maxSelections - others
                                                    : selectedIds.length < currentModifier.maxSelections);

                                                if (useQty) {
                                                    return (
                                                        <div
                                                            key={option.id}
                                                            className={`p-5 rounded-[1.5rem] border-2 transition-all flex items-center justify-between ${
                                                                isUnavailable
                                                                    ? 'bg-slate-50 border-slate-100 text-slate-300 opacity-50'
                                                                    : isSelected
                                                                        ? 'bg-slate-900 border-slate-900 text-white shadow-xl shadow-slate-900/10'
                                                                        : 'bg-white border-slate-50 text-slate-900'
                                                            }`}
                                                        >
                                                            <div className="flex items-center gap-4 min-w-0">
                                                                <span className={`font-black italic uppercase text-sm tracking-tighter truncate ${isUnavailable ? 'line-through' : ''}`}>
                                                                    {option.name}
                                                                </span>
                                                                {isUnavailable && (
                                                                    <span className="text-[8px] font-black uppercase bg-red-50 text-red-400 px-2 py-0.5 rounded-full tracking-widest shrink-0">
                                                                        Sin stock
                                                                    </span>
                                                                )}
                                                                {formatOptionPrice(basePrice, option.priceAdjustment, optionShowsFinalPrice(currentModifier), currentModifier.priceIsFinal) && (
                                                                    <span className={`text-[10px] font-black px-2 py-1 rounded-lg shrink-0 ${
                                                                        isUnavailable ? 'bg-slate-100 text-slate-300' :
                                                                        isSelected ? 'bg-white/10 text-orange-400' : 'bg-orange-50 text-orange-500'
                                                                    }`}>
                                                                        {formatOptionPrice(basePrice, option.priceAdjustment, optionShowsFinalPrice(currentModifier), currentModifier.priceIsFinal)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Quitar ${option.name}`}
                                                                    disabled={isUnavailable || qty <= 0}
                                                                    onClick={() => setOptionQuantity(currentModifier.groupId, option.id, qty - 1, currentModifier.maxSelections)}
                                                                    className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center font-black transition-all active:scale-90 ${
                                                                        qty <= 0 || isUnavailable
                                                                            ? 'border-slate-200/40 text-slate-400 cursor-not-allowed'
                                                                            : isSelected
                                                                                ? 'border-white/30 text-white hover:bg-white/10'
                                                                                : 'border-slate-200 text-slate-900'
                                                                    }`}
                                                                >
                                                                    <Minus size={16} strokeWidth={3} />
                                                                </button>
                                                                <span className={`w-8 text-center text-lg font-black italic tabular-nums ${isSelected ? 'text-orange-400' : 'text-slate-900'}`}>
                                                                    {qty}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Agregar ${option.name}`}
                                                                    disabled={!canAdd}
                                                                    onClick={() => setOptionQuantity(currentModifier.groupId, option.id, qty + 1, currentModifier.maxSelections)}
                                                                    className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center font-black transition-all active:scale-90 ${
                                                                        !canAdd
                                                                            ? 'border-slate-200/40 text-slate-400 cursor-not-allowed'
                                                                            : isSelected
                                                                                ? 'border-orange-400 text-orange-400 hover:bg-orange-500/20'
                                                                                : 'border-slate-200 text-slate-900 hover:border-orange-300 hover:text-orange-500'
                                                                    }`}
                                                                >
                                                                    <Plus size={16} strokeWidth={3} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                }

                                                return (
                                                    <button
                                                        key={option.id}
                                                        onClick={() => !isUnavailable && toggleOption(
                                                            currentModifier.groupId, 
                                                            option.id, 
                                                            currentModifier.type,
                                                            currentModifier.maxSelections
                                                        )}
                                                        disabled={isUnavailable}
                                                        className={`p-5 rounded-[1.5rem] border-2 transition-all flex items-center justify-between group active:scale-[0.98] ${
                                                            isUnavailable
                                                            ? 'bg-slate-50 border-slate-100 text-slate-300 cursor-not-allowed opacity-50'
                                                            : isSelected 
                                                            ? 'bg-slate-900 border-slate-900 text-white shadow-xl shadow-slate-900/10' 
                                                            : 'bg-white border-slate-50 text-slate-900 hover:border-orange-200'
                                                        }`}
                                                    >
                                                        <div className="flex items-center gap-4">
                                                            <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
                                                                isUnavailable ? 'border-slate-200 bg-slate-100' :
                                                                isSelected ? 'bg-orange-500 border-orange-500' : 'border-slate-200 group-hover:border-orange-300'
                                                            }`}>
                                                                {isSelected && !isUnavailable && <Check size={14} className="text-white" strokeWidth={4} />}
                                                                {isUnavailable && <X size={10} className="text-slate-300" strokeWidth={3} />}
                                                            </div>
                                                            <span className={`font-black italic uppercase text-sm tracking-tighter ${isUnavailable ? 'line-through' : ''}`}>
                                                                {option.name}
                                                            </span>
                                                            {isUnavailable && (
                                                                <span className="text-[8px] font-black uppercase bg-red-50 text-red-400 px-2 py-0.5 rounded-full tracking-widest">
                                                                    Sin stock
                                                                </span>
                                                            )}
                                                        </div>
                                                        {formatOptionPrice(basePrice, option.priceAdjustment, optionShowsFinalPrice(currentModifier), currentModifier.priceIsFinal) && (
                                                            <span className={`text-[10px] font-black px-2 py-1 rounded-lg ${
                                                                isUnavailable ? 'bg-slate-100 text-slate-300' :
                                                                isSelected ? 'bg-white/10 text-orange-400' : 'bg-orange-50 text-orange-500'
                                                            }`}>
                                                                {formatOptionPrice(basePrice, option.priceAdjustment, optionShowsFinalPrice(currentModifier), currentModifier.priceIsFinal)}
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })
                                        ) : (
                                            <div className="py-12 flex flex-col items-center justify-center text-center space-y-3 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-200">
                                                <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-900">
                                                    <Search size={20} />
                                                </div>
                                                <div>
                                                    <p className="font-black italic uppercase text-xs text-slate-900 tracking-tight">No hay resultados</p>
                                                    <p className="text-[10px] font-bold text-slate-900 uppercase tracking-widest mt-1">Intenta con otra palabra</p>
                                                </div>
                                                <button 
                                                    onClick={() => setSearchQuery('')}
                                                    className="text-[9px] font-black uppercase text-orange-500 hover:underline"
                                                >
                                                    Limpiar búsqueda
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                /* ── SUMMARY STEP (last) ── */
                                <div className="space-y-8">
                                    <div className="relative">
                                        <div className="w-10 h-[2px] bg-orange-500 mb-2" />
                                        <h3 className="text-3xl font-black italic tracking-tighter uppercase text-slate-900">
                                            REVISA TU PEDIDO
                                        </h3>
                                        <p className="text-slate-900 font-bold uppercase text-[10px] tracking-widest mt-1">
                                            Todo listo para sumarlo al carrito
                                        </p>
                                    </div>

                                     <div className="bg-slate-50 rounded-[2rem] p-6 space-y-4 border border-slate-100">
                                        {/* Main selections summary */}
                                        {mainSteps.map(group => {
                                            const selectedIds = selections[group.groupId] || [];
                                            if (selectedIds.length === 0) return null;
                                            const summarized = summarizeSelectedIds(selectedIds);
                                            
                                            return (
                                                <div key={group.groupId} className="flex flex-col gap-1 border-b border-slate-200/50 pb-3 last:border-0 last:pb-0">
                                                    <p className="text-[10px] font-black uppercase text-orange-500 tracking-widest italic">{group.displayName}</p>
                                                    <div className="flex flex-wrap gap-2">
                                                        {summarized.map(({ id: optId, qty }) => {
                                                            const opt = group.options.find(o => o.id === optId);
                                                            return (
                                                                <span key={optId} className="bg-white px-3 py-1 rounded-full text-xs font-bold text-slate-900 shadow-sm border border-slate-100">
                                                                    {opt?.name}{qty > 1 ? ` ×${qty}` : ''}
                                                                    {opt && !optionShowsFinalPrice(group) && opt.priceAdjustment !== 0 && (
                                                                        <span className="ml-1 text-orange-500 text-[10px]">
                                                                            +${Number(opt.priceAdjustment * qty).toLocaleString('es-CL')}
                                                                        </span>
                                                                    )}
                                                                    {opt && optionShowsFinalPrice(group) && (
                                                                        <span className="ml-1 text-orange-500 text-[10px]">
                                                                            {formatOptionPrice(basePrice, opt.priceAdjustment, true, group.priceIsFinal)}
                                                                        </span>
                                                                    )}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* Dynamic Upsell Formato */}
                                    {(() => {
                                        const canEnlarge = !tableSession && channelOffersSizeUpgrade('web') && canEnlargeBySize(product.category, product.name);
                                        const formatoGroup = findSizeModifierGroup(mainSteps);
                                        const selectedOptId = formatoGroup ? (selections[formatoGroup.groupId] || [])[0] : null;
                                        const upgrade = nextSizeUpgrade(formatoGroup, selectedOptId);
                                        const isUpsold = !!(originalFormatoId && selectedOptId && selectedOptId !== originalFormatoId);
                                        if (!canEnlarge || !formatoGroup || (!upgrade && !isUpsold)) return null;
                                        return (
                                            <div className="space-y-2">
                                                {upgrade && !isUpsold && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleOption(formatoGroup.groupId, upgrade.next.id, 'SINGLE_SELECT', 1)}
                                                        className="w-full p-4 rounded-2xl border-2 border-orange-200 bg-orange-50 hover:bg-orange-100 flex items-center justify-between"
                                                    >
                                                        <span className="font-black italic uppercase text-sm text-orange-700">
                                                            Agrandar a {upgrade.next.name}
                                                        </span>
                                                        <span className="text-xs font-black text-orange-600">
                                                            {formatOptionPrice(basePrice, upgrade.next.priceAdjustment, true, formatoGroup.priceIsFinal)}
                                                        </span>
                                                    </button>
                                                )}
                                                {isUpsold && originalFormatoId && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleOption(formatoGroup.groupId, originalFormatoId, 'SINGLE_SELECT', 1)}
                                                        className="w-full p-4 rounded-2xl border-2 border-slate-200 bg-slate-50 flex items-center justify-between"
                                                    >
                                                        <span className="font-black italic uppercase text-sm text-slate-900">Volver al tamaño anterior</span>
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* Quick Toggles Section (optional single-option groups) */}
                                    {quickToggles.length > 0 && !tableSession && (
                                        <div className="space-y-3">
                                            <div className="flex items-center gap-2">
                                                <Plus size={14} className="text-orange-500" />
                                                <p className="text-[10px] font-black uppercase text-slate-900 tracking-widest italic">
                                                    ¿Quieres agregar algo más?
                                                </p>
                                            </div>
                                            <div className="grid grid-cols-1 gap-2">
                                                {quickToggles.map(group => {
                                                    const opt = group.options[0];
                                                    if (!opt) return null;
                                                    const isSelected = (selections[group.groupId] || []).includes(opt.id);
                                                    
                                                    return (
                                                        <button
                                                            key={group.groupId}
                                                            onClick={() => toggleOption(group.groupId, opt.id, 'SINGLE_SELECT', 1)}
                                                            className={`p-4 rounded-2xl border-2 flex items-center justify-between transition-all active:scale-[0.98] ${
                                                                isSelected 
                                                                    ? 'border-orange-400 bg-orange-50 shadow-md' 
                                                                    : 'border-slate-100 bg-white hover:border-slate-200'
                                                            }`}
                                                        >
                                                            <div className="flex items-center gap-3">
                                                                <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                                                                    isSelected ? 'bg-orange-500 border-orange-500' : 'border-slate-200'
                                                                }`}>
                                                                    {isSelected && <Check size={12} className="text-white" strokeWidth={4} />}
                                                                </div>
                                                                <span className="font-black italic uppercase text-xs tracking-tighter text-slate-900">
                                                                    {group.displayName}
                                                                </span>
                                                            </div>
                                                            {formatOptionPrice(basePrice, opt.priceAdjustment, optionShowsFinalPrice(group), group.priceIsFinal) && (
                                                                <span className="text-[10px] font-black text-orange-500">
                                                                    {formatOptionPrice(basePrice, opt.priceAdjustment, optionShowsFinalPrice(group), group.priceIsFinal)}
                                                                </span>
                                                            )}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}

                                    {/* Quantity Selector */}
                                    <div className="pt-4 mt-4 border-t-2 border-dashed border-slate-200">
                                        <div className="flex items-center justify-between">
                                            <div className="flex flex-col">
                                                <span className="font-black italic uppercase text-sm text-slate-900 tracking-tighter leading-tight">
                                                    {packOption ? packLineLabel(product.name, packOption.name, quantity) : 'Cantidad'}
                                                </span>
                                                {product.maxQuantity != null && product.maxQuantity < 999 && (
                                                    <span className={`text-[9px] font-black uppercase tracking-wider mt-0.5 ${
                                                        product.maxQuantity <= 3 ? 'text-amber-500' : 'text-slate-300'
                                                    }`}>
                                                        Stock: {product.maxQuantity} disponible{product.maxQuantity !== 1 ? 's' : ''}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-3">
                                                <button
                                                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                                                    className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center font-black text-lg transition-all active:scale-90 ${
                                                        quantity <= 1 ? 'border-slate-100 text-slate-200 cursor-not-allowed' : 'border-slate-200 text-slate-900 hover:border-orange-300 hover:text-orange-500'
                                                    }`}
                                                    disabled={quantity <= 1}
                                                >
                                                    <Minus size={16} strokeWidth={3} />
                                                </button>
                                                <span className="w-8 text-center text-xl font-black italic text-slate-900 tabular-nums">{quantity}</span>
                                                <button
                                                    onClick={() => {
                                                        const max = product.maxQuantity ?? 999;
                                                        setQuantity(Math.min(quantity + 1, max));
                                                    }}
                                                    disabled={product.maxQuantity != null && quantity >= product.maxQuantity}
                                                    className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center font-black text-lg transition-all active:scale-90 ${
                                                        product.maxQuantity != null && quantity >= product.maxQuantity
                                                            ? 'border-red-100 text-red-300 cursor-not-allowed bg-red-50'
                                                            : 'border-slate-200 text-slate-900 hover:border-orange-300 hover:text-orange-500'
                                                    }`}
                                                >
                                                    <Plus size={16} strokeWidth={3} />
                                                </button>
                                            </div>
                                        </div>
                                        {product.maxQuantity != null && quantity >= product.maxQuantity && product.maxQuantity < 999 && (
                                            <p className="text-[9px] font-black text-red-500 uppercase tracking-wider text-right mt-1 animate-in fade-in">
                                                Máximo disponible por inventario
                                            </p>
                                        )}
                                    </div>

                                    {/* Total */}
                                    <div className="flex justify-between items-center">
                                        <span className="font-black italic uppercase text-sm text-slate-900 tracking-tighter">Total Personalizado</span>
                                        <span className="text-2xl font-black italic text-[#f2642e] tracking-tighter">
                                            ${(finalPrice * quantity).toLocaleString('es-CL')}
                                        </span>
                                    </div>
                                    
                                    <div className="p-4 bg-orange-50 rounded-2xl border border-orange-100 flex items-start gap-4">
                                        <ChefHat className="text-orange-500 shrink-0" size={24} />
                                        <p className="text-[10px] font-bold text-slate-900 leading-relaxed uppercase italic">
                                            Nuestros chefs prepararán tu pedido siguiendo exactamente las personalizaciones que has seleccionado. ¡Buen provecho!
                                        </p>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer Actions */}
                {!isSuccess && (
                    <footer className="absolute bottom-0 left-0 right-0 p-6 md:p-8 bg-white/80 backdrop-blur-xl border-t border-slate-50 flex items-center gap-4 z-20">
                        {step > 0 && (
                            <button 
                                onClick={handleBack}
                                className="w-16 h-16 rounded-[1.5rem] border-2 border-slate-50 flex items-center justify-center text-slate-900 hover:text-[#f2642e] transition-all hover:border-slate-200"
                            >
                                <ChevronLeft size={24} />
                            </button>
                        )}
                        <button 
                            onClick={handleNext}
                            disabled={isAdding}
                            className={`flex-1 h-16 rounded-[2rem] font-black uppercase text-sm tracking-[0.2em] shadow-2xl shadow-orange-500/10 transition-all active:scale-95 flex items-center justify-center gap-3 italic
                                ${!isAdding ? 'bg-slate-900 text-white hover:bg-orange-600' : 'bg-slate-100 text-slate-300 cursor-not-allowed'}`}
                        >
                            {isAdding ? (
                                <Loader2 className="animate-spin" size={20} />
                            ) : (
                                <>
                                    <span>
                                        {isLastStep ? 'Agregar al Pedido' : 'Continuar'}
                                    </span>
                                    {isLastStep ? <ShoppingBag size={20} /> : <ChevronRight size={20} />}
                                </>
                            )}
                        </button>
                    </footer>
                )}
            </div>
        </div>
    );
};
