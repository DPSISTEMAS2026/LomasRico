'use client';

import { useEffect, useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';
import { authFetch } from '../../../../services/authFetch';
import { API_URL } from '../../../../services/api';
import {
    OptionConsumptionRow,
    draftFromApiRule,
    toApiRulePayload,
    type InventoryLite,
    type OptionConsumptionDraft,
} from './OptionConsumptionEditor';

type OptionLite = {
    id: string;
    name: string;
    inventoryItemId?: string | null;
};

export default function ModifierRecipeModal({
    option,
    groupName,
    role,
    inventory: preloadedInventory,
    onClose,
    onSaved,
}: {
    option: OptionLite;
    groupName: string;
    role?: string;
    inventory?: InventoryLite[];
    onClose: () => void;
    onSaved: (savedDraft?: OptionConsumptionDraft) => void;
}) {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [inventory, setInventory] = useState<InventoryLite[]>(preloadedInventory || []);
    const [draft, setDraft] = useState<OptionConsumptionDraft>({ mode: 'NONE', items: [] });
    const [error, setError] = useState('');

    useEffect(() => {
        (async () => {
            setLoading(true);
            try {
                const [invRes, optRes] = await Promise.all([
                    preloadedInventory?.length ? Promise.resolve(null) : authFetch(`${API_URL}/inventory`),
                    authFetch(`${API_URL}/inventory-v2/modifier-option/${option.id}/rule`),
                ]);
                if (invRes && invRes.ok) {
                    setInventory(await invRes.json());
                }
                if (optRes.ok) {
                    const data = await optRes.json();
                    setDraft(draftFromApiRule(data.rule, data.inventoryItemId, role));
                } else {
                    setDraft(draftFromApiRule(null, option.inventoryItemId, role));
                }
            } catch {
                setError('No se pudo cargar inventario');
            } finally {
                setLoading(false);
            }
        })();
    }, [option.id, option.inventoryItemId, role, preloadedInventory]);

    const handleSave = async () => {
        setSaving(true);
        setError('');
        try {
            const payload = toApiRulePayload(draft);
            const [linkRes, ruleRes] = await Promise.all([
                authFetch(`${API_URL}/inventory-v2/modifier-option/${option.id}/link`, {
                    method: 'PUT',
                    body: JSON.stringify({ inventoryItemId: payload.inventoryItemId ?? null }),
                }),
                authFetch(`${API_URL}/inventory-v2/modifier-option/${option.id}/rule`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                }),
            ]);
            if (!linkRes.ok || !ruleRes.ok) throw new Error();
            onSaved(draft);
        } catch {
            setError('Error al guardar');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4">
                <div className="flex items-center justify-between">
                    <div>
                        <p className="text-[10px] font-black uppercase text-orange-500">{groupName}</p>
                        <h3 className="text-lg font-black italic uppercase text-slate-900">{option.name}</h3>
                    </div>
                    <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100">
                        <X size={18} />
                    </button>
                </div>

                {loading ? (
                    <div className="py-10 flex justify-center">
                        <Loader2 className="animate-spin text-orange-500" />
                    </div>
                ) : (
                    <OptionConsumptionRow
                        optionName={option.name}
                        role={role}
                        draft={draft}
                        inventory={inventory}
                        onChange={setDraft}
                    />
                )}

                {error && <p className="text-xs font-bold text-red-600">{error}</p>}

                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-black uppercase">
                        Cancelar
                    </button>
                    <button
                        type="button"
                        disabled={saving || loading}
                        onClick={() => void handleSave()}
                        className="px-5 py-2 rounded-xl bg-orange-500 text-white text-xs font-black uppercase flex items-center gap-1.5"
                    >
                        {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar
                    </button>
                </div>
            </div>
        </div>
    );
}
