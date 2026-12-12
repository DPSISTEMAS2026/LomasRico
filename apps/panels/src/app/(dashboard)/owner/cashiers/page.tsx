'use client';

import { useState, useEffect } from 'react';
import {
    User,
    Trash2,
    Users,
    Loader2,
    PlusCircle,
    CheckSquare,
    Square,
    ChevronUp,
    Save,
    RefreshCw,
    ShieldCheck,
    Lock,
    Unlock,
    Banknote,
    Clock,
    FileText,
    TrendingUp,
    TrendingDown,
    Activity,
    DollarSign
} from 'lucide-react';
import { API_URL } from '../../../../services/api';
import { authFetch } from '../../../../services/authFetch';
import { isModulePaused } from '../../../../config/features';
import { useAuth } from '../../../../context/AuthContext';

// ------------------------------------------------------------------
// Definición de TODOS los módulos disponibles en el panel
// ------------------------------------------------------------------
const ADMIN_ONLY = ['ADMIN'];
const ALL_MODULES = [
    { id: 'salon', label: 'Salón (mesas)', desc: 'Atender mesas, comensales y cuentas aparte.', roles: ['ADMIN', 'CASHIER', 'WAITER'] },
    { id: 'pos', label: 'Caja / Retiro', desc: 'Cobrar pedidos para llevar en el mostrador.', roles: ['ADMIN', 'CASHIER'] },
    { id: 'kitchen', label: 'Cocina (KDS)', desc: 'Ver y gestionar tickets en pantalla de cocina.', roles: ['ADMIN', 'CASHIER', 'KITCHEN', 'WAITER'] },
    { id: 'driver', label: 'Reparto', desc: 'Cola de despachos, Maps/Waze y estados de entrega.', roles: ['ADMIN', 'CASHIER', 'DRIVER'] },
    { id: 'catalog', label: 'Catálogo', desc: 'Ver y editar el catálogo de productos.', roles: ADMIN_ONLY },
    { id: 'inventory', label: 'Inventario', desc: 'Ver y gestionar el stock de ingredientes.', roles: ADMIN_ONLY },
    { id: 'recipes', label: 'Recetas', desc: 'Crear y editar recetas de producción.', roles: ADMIN_ONLY },
    { id: 'reports', label: 'Reportes', desc: 'Ver reportes de ventas y estadísticas.', roles: ADMIN_ONLY },
    { id: 'banners', label: 'Marketing', desc: 'Gestionar banners, promociones y códigos de descuento.', roles: ADMIN_ONLY },
    { id: 'whatsapp', label: 'WhatsApp Bot', desc: 'Gestionar conversaciones de WhatsApp.', roles: ADMIN_ONLY },
    { id: 'cashiers', label: 'Personal (Equipo)', desc: 'Crear y gestionar usuarios del equipo.', roles: ADMIN_ONLY },
].filter((m) => !isModulePaused(m.id));

const modulesForRole = (role: string) => ALL_MODULES.filter((m) => m.roles.includes(role));

const ROLES = [
    { value: 'CASHIER', label: 'Cajero/a', plural: 'Cajeros', color: 'bg-blue-500' },
    { value: 'WAITER', label: 'Garzón', plural: 'Garzones', color: 'bg-emerald-600' },
    { value: 'KITCHEN', label: 'Cocina', plural: 'Cocina', color: 'bg-orange-500' },
    { value: 'DRIVER', label: 'Repartidor', plural: 'Repartidores', color: 'bg-orange-500' },
    { value: 'ADMIN', label: 'Administrador/a', plural: 'Administradores', color: 'bg-slate-900' },
];

function getRoleInfo(role: string) {
    return ROLES.find(r => r.value === role) || { value: role, label: role, color: 'bg-slate-400' };
}

function parseModules(raw: any): string[] {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { return JSON.parse(raw); } catch { return []; }
}

// ------------------------------------------------------------------
// Sub-componente tarjeta de miembro del equipo
// ------------------------------------------------------------------
function TeamMemberCard({
    member, roleOptions, onDelete, onSaveModules, onSaveRole, onSavePin,
}: {
    member: any;
    roleOptions: typeof ROLES;
    onDelete: (id: string) => void;
    onSaveModules: (id: string, modules: string[]) => Promise<void>;
    onSaveRole: (id: string, role: string) => Promise<void>;
    onSavePin: (id: string, pin: string) => Promise<boolean>;
}) {
    const [expanded, setExpanded] = useState(false);
    const [modules, setModules] = useState<string[]>(() => parseModules(member.modules));
    const [role, setRole] = useState(member.role);
    const [pin, setPin] = useState('');
    const [saving, setSaving] = useState(false);
    const roleInfo = getRoleInfo(role);
    const roleModules = modulesForRole(role);

    const toggleModule = (id: string) => setModules(prev => prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]);

    const handleSave = async () => {
        if (pin && !/^\d{4}$/.test(pin)) return alert('El PIN debe ser numérico de 4 dígitos');
        setSaving(true);
        if (role !== member.role) await onSaveRole(member.id, role);
        const nextModules = role === 'DRIVER' ? ['driver'] : modules.filter(m => roleModules.some(rm => rm.id === m));
        await onSaveModules(member.id, nextModules);
        if (pin && await onSavePin(member.id, pin)) setPin('');
        setSaving(false);
        setExpanded(false);
    };

    const isInShift = member.shifts?.some((s: any) => s.status === 'OPEN');

    return (
        <div className={`bg-white rounded-3xl md:rounded-[2.5rem] border transition-all duration-300 overflow-hidden ${expanded ? 'border-orange-300 shadow-lg shadow-orange-500/10' : 'border-slate-100 shadow-sm hover:border-slate-900'}`}>
            <div className="p-4 md:p-8 flex flex-col sm:flex-row justify-between items-center sm:items-start gap-4">
                <div className="flex items-center gap-4 w-full sm:w-auto">
                    <div className="relative shrink-0">
                        <div className="w-12 h-12 md:w-14 md:h-14 bg-slate-50 rounded-xl md:rounded-2xl flex items-center justify-center text-slate-800 border-2 border-white shadow-sm">
                            <User size={24} className="md:w-7 md:h-7" />
                        </div>
                        <div className={`absolute -bottom-1 -right-1 w-5 h-5 md:w-6 md:h-6 rounded-full border-2 border-white flex items-center justify-center text-[7px] md:text-[8px] font-black text-white ${roleInfo.color}`}>
                            {roleInfo.label[0]}
                        </div>
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 className="font-black italic text-lg md:text-xl uppercase tracking-tighter text-slate-900 truncate">{member.name}</h3>
                        <p className="text-[9px] md:text-[10px] font-bold text-slate-800 uppercase tracking-widest truncate">{roleInfo.label} · {member.email}</p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <div className="flex items-center gap-1.5">
                                <div className={`w-1.5 h-1.5 rounded-full ${isInShift ? 'bg-green-500 animate-pulse' : 'bg-slate-300'}`} />
                                <span className="text-[9px] md:text-[10px] font-black uppercase text-slate-800 whitespace-nowrap">{isInShift ? 'En Turno' : 'Sin turno'}</span>
                            </div>
                            <span className="text-[9px] font-black text-slate-200">·</span>
                            <span className="text-[9px] md:text-[10px] font-black text-orange-500 whitespace-nowrap">{modules.length} módulos</span>
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                    <button onClick={() => setExpanded(!expanded)} className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 md:py-2 rounded-xl md:rounded-2xl text-[10px] md:text-xs font-black uppercase italic transition-all ${expanded ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-800 hover:bg-slate-900 hover:text-white'}`}>
                        {expanded ? <><ChevronUp size={14} /> Cerrar</> : <><ShieldCheck size={14} /> Permisos</>}
                    </button>
                    <button onClick={() => onDelete(member.id)} className="p-2.5 text-slate-200 hover:text-red-500 transition-colors shrink-0"><Trash2 size={18} /></button>
                </div>
            </div>

            {expanded && (
                <div className="border-t border-slate-100 p-5 md:p-8 space-y-6 md:space-y-8 bg-slate-50/50">
                    <div>
                        <p className="text-[9px] md:text-[10px] font-black uppercase text-slate-800 tracking-[0.2em] mb-3 ml-1">Rol base</p>
                        <div className="flex flex-wrap gap-2 md:gap-3">
                            {roleOptions.map(r => (
                                <button key={r.value} onClick={() => { setRole(r.value); if (r.value === 'DRIVER') setModules(['driver']); }} className={`flex-1 sm:flex-none px-4 md:px-5 py-2 rounded-full text-[10px] md:text-xs font-black uppercase italic transition-all border-2 ${role === r.value ? `${r.color} text-white border-transparent shadow-lg` : 'border-slate-200 text-slate-800 hover:border-slate-900 hover:text-slate-900'}`}>
                                    {r.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-3 ml-1">
                            <p className="text-[9px] md:text-[10px] font-black uppercase text-slate-800 tracking-[0.2em]">Acceso a módulos</p>
                            {role !== 'DRIVER' && (
                                <div className="flex gap-2">
                                    <button onClick={() => setModules(roleModules.map(m => m.id))} className="text-[8px] md:text-[9px] font-black uppercase text-orange-500 hover:text-orange-700">Todo</button>
                                    <span className="text-slate-300">·</span>
                                    <button onClick={() => setModules([])} className="text-[8px] md:text-[9px] font-black uppercase text-slate-800 hover:text-slate-600">Ninguno</button>
                                </div>
                            )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3">
                            {roleModules.map(mod => {
                                const checked = role === 'DRIVER' || modules.includes(mod.id);
                                return (
                                    <button key={mod.id} type="button" disabled={role === 'DRIVER'} onClick={() => toggleModule(mod.id)} className={`flex items-start gap-3 p-3 md:p-4 rounded-xl md:rounded-2xl text-left transition-all border-2 ${checked ? 'border-orange-300 bg-orange-50' : 'border-slate-100 bg-white hover:border-slate-300'} ${role === 'DRIVER' ? 'cursor-default' : ''}`}>
                                        <div className={`mt-0.5 shrink-0 transition-colors ${checked ? 'text-orange-500' : 'text-slate-300'}`}>
                                            {checked ? <CheckSquare size={18} /> : <Square size={18} />}
                                        </div>
                                        <div>
                                            <p className={`text-[11px] md:text-xs font-black uppercase italic tracking-tighter transition-colors ${checked ? 'text-slate-900' : 'text-slate-800'}`}>{mod.label}</p>
                                            <p className="text-[9px] md:text-[10px] font-bold text-slate-800 leading-tight mt-0.5">{mod.desc}</p>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div>
                        <p className="text-[9px] md:text-[10px] font-black uppercase text-slate-800 tracking-[0.2em] mb-3 ml-1">Nuevo PIN</p>
                        <input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} className="w-40 bg-white border-2 border-slate-200 rounded-2xl px-5 py-3 font-black text-lg outline-none focus:border-orange-500 tracking-[0.8em] text-center" placeholder="••••" />
                    </div>

                    {role !== 'DRIVER' && <div className="bg-slate-900 rounded-[2rem] p-6 md:p-8 text-white">
                        <div className="flex justify-between items-center">
                            <div className="flex items-center gap-4">
                                <div className={`p-3 rounded-2xl ${member.canDiscount ? 'bg-orange-500' : 'bg-slate-800'}`}>
                                    <DollarSign size={20} />
                                </div>
                                <div>
                                    <p className="font-black uppercase italic tracking-tighter text-sm md:text-base">Permiso de Descuento</p>
                                    <p className="text-[9px] font-bold text-slate-800 uppercase tracking-widest">Habilita botón de descuento en el POS</p>
                                </div>
                            </div>
                            <button
                                onClick={async () => {
                                    const next = !member.canDiscount;
                                    await authFetch(`${API_URL}/cashiers/${member.id}/permissions`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ canDiscount: next })
                                    });
                                    onSaveModules(member.id, modules); // Trigger reload
                                }}
                                className={`w-14 h-8 rounded-full p-1 transition-all ${member.canDiscount ? 'bg-orange-500' : 'bg-slate-700'}`}
                            >
                                <div className={`w-6 h-6 rounded-full bg-white transition-transform ${member.canDiscount ? 'translate-x-6' : 'translate-x-0'}`} />
                            </button>
                        </div>
                    </div>}

                    <div className="flex flex-col sm:flex-row justify-end gap-2 md:gap-3 pt-2">
                        <button onClick={() => setExpanded(false)} className="order-2 sm:order-1 px-6 py-3 rounded-xl md:rounded-2xl border border-slate-200 text-[10px] md:text-xs font-black uppercase italic text-slate-800 hover:text-slate-900 hover:border-slate-900">Cancelar</button>
                        <button onClick={handleSave} disabled={saving} className="order-1 sm:order-2 flex items-center justify-center gap-2 bg-slate-900 text-white px-8 py-3.5 md:py-3 rounded-xl md:rounded-2xl text-[10px] md:text-xs font-black uppercase italic hover:bg-orange-600 shadow-lg active:scale-95 transition-all">
                            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar Cambios
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

// ------------------------------------------------------------------
// Página principal
// ------------------------------------------------------------------
const METHOD_LABEL: Record<string, string> = {
    CASH: 'Efectivo',
    DEBIT: 'Débito',
    CREDIT: 'Crédito',
    TRANSFER: 'Transferencia',
    MERCADO_PAGO: 'MercadoPago',
    MP: 'MercadoPago',
    TUU: 'Web TUU',
    EDENRED: 'Edenred',
    PLUXEE: 'Pluxee',
    JUNAEB: 'Junaeb',
    FOOD_CARD: 'Tarjeta alimentación',
    OTHER: 'Otro',
};

function chileYmd(d = new Date()) {
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}

function chileDaysAgo(days: number) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return chileYmd(d);
}

export default function CashiersManagementPage() {
    const { user } = useAuth();
    const roleOptions = user?.role === 'OWNER' ? ROLES : ROLES.filter(r => r.value !== 'ADMIN');
    const [tab, setTab] = useState<'TEAM' | 'SHIFTS'>('TEAM');
    const [members, setMembers] = useState<any[]>([]);
    const [shifts, setShifts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [showNewForm, setShowNewForm] = useState(false);
    const [successMsg, setSuccessMsg] = useState('');
    const [myPin, setMyPin] = useState('');
    const [shiftFrom, setShiftFrom] = useState(() => chileDaysAgo(14));
    const [shiftTo, setShiftTo] = useState(() => chileYmd());
    const [expandedShiftId, setExpandedShiftId] = useState<string | null>(null);

    const [newMember, setNewMember] = useState({
        name: '', email: '', pin: '', role: 'CASHIER', modules: [] as string[]
    });
    const [creating, setCreating] = useState(false);

    useEffect(() => { loadData(); }, [tab]);

    const loadData = async () => {
        setLoading(true);
        try {
            if (tab === 'TEAM') {
                const res = await authFetch(`${API_URL}/cashiers`);
                const data = await res.json();
                setMembers(Array.isArray(data) ? data : []);
            } else {
                const q = new URLSearchParams();
                if (shiftFrom) q.set('from', shiftFrom);
                if (shiftTo) q.set('to', shiftTo);
                const res = await authFetch(`${API_URL}/shifts?${q.toString()}`);
                const data = await res.json();
                setShifts(Array.isArray(data) ? data : []);
            }
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async () => {
        if (!newMember.name || !newMember.email || !newMember.pin) return alert('Completa nombre, email y PIN');
        if (newMember.pin.length !== 4 || isNaN(Number(newMember.pin))) return alert('El PIN debe ser numérico de 4 dígitos');

        setCreating(true);
        try {
            const res = await authFetch(`${API_URL}/cashiers`, {
                method: 'POST', body: JSON.stringify(newMember)
            });
            if (res.ok) {
                setNewMember({ name: '', email: '', pin: '', role: 'CASHIER', modules: [] });
                setShowNewForm(false);
                showSuccess('Usuario creado correctamente');
                loadData();
            } else {
                const err = await res.json(); alert(err.message || 'Error al crear usuario');
            }
        } catch { alert('Error de conexión'); }
        finally { setCreating(false); }
    };

    const send = async (path: string, method: string, body: unknown | undefined, okMsg: string) => {
        const res = await authFetch(`${API_URL}/cashiers/${path}`, {
            method, body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => null);
            alert(err?.message || 'No se pudo guardar');
            return false;
        }
        showSuccess(okMsg);
        loadData();
        return true;
    };

    const handleDelete = async (id: string) => {
        if (!confirm('¿Eliminar este usuario del equipo?')) return;
        await send(id, 'DELETE', undefined, 'Usuario eliminado');
    };

    const handleSaveModules = async (id: string, modules: string[]) => {
        await send(`${id}/modules`, 'PATCH', { modules }, 'Permisos actualizados');
    };

    const handleSaveRole = async (id: string, role: string) => {
        await send(`${id}/role`, 'PATCH', { role }, 'Rol actualizado');
    };

    const handleSavePin = (id: string, pin: string) => send(`${id}/pin`, 'PATCH', { pin }, 'PIN actualizado');

    const showSuccess = (msg: string) => { setSuccessMsg(msg); setTimeout(() => setSuccessMsg(''), 3000); };
    const toggleNewModule = (id: string) => setNewMember(p => ({ ...p, modules: p.modules.includes(id) ? p.modules.filter(m => m !== id) : [...p.modules, id] }));

    return (
        <div className="space-y-6 md:space-y-10 animate-in fade-in duration-700 pb-20 min-w-0 overflow-x-hidden">
            {successMsg && (
                <div className="fixed top-6 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:right-6 z-[100] bg-slate-900 border border-slate-800 text-white px-6 py-4 rounded-2xl font-black uppercase text-[10px] md:text-xs italic tracking-[0.2em] shadow-2xl animate-in slide-in-from-top-4 flex items-center gap-3 w-[90%] md:w-auto">
                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse shrink-0" />
                    ✓ {successMsg}
                </div>
            )}

            {/* Header */}
            <header className="flex flex-col lg:flex-row justify-between items-center md:items-start lg:items-end gap-4 px-1">
                <div className="w-full lg:flex-1 min-w-0 pl-14 lg:pl-0 text-right lg:text-left">
                    <h1 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase leading-none text-slate-900">
                        ADMIN <span className="text-orange-500">PRO</span>
                    </h1>
                    <p className="text-slate-800 font-bold uppercase text-[8px] md:text-[10px] tracking-widest mt-2 px-1">
                        Control de Equipo · Arqueos de Caja
                    </p>
                </div>
                <div className="flex shrink-0 bg-slate-100 rounded-2xl md:rounded-[2rem] p-1.5 w-full md:w-auto overflow-x-auto no-scrollbar scroll-smooth">
                    <button
                        onClick={() => setTab('TEAM')}
                        className={`flex-1 md:flex-none px-5 md:px-7 py-3 md:py-3.5 rounded-xl md:rounded-full font-black uppercase text-[10px] md:text-xs tracking-widest transition-all whitespace-nowrap italic ${tab === 'TEAM' ? 'bg-white shadow-xl text-slate-900' : 'text-slate-800 hover:text-slate-600'}`}
                    >
                        Lista de Personal
                    </button>
                    <button
                        onClick={() => setTab('SHIFTS')}
                        className={`flex-1 md:flex-none px-5 md:px-7 py-3 md:py-3.5 rounded-xl md:rounded-full font-black uppercase text-[10px] md:text-xs tracking-widest transition-all whitespace-nowrap italic ${tab === 'SHIFTS' ? 'bg-white shadow-xl text-slate-900' : 'text-slate-800 hover:text-slate-600'}`}
                    >
                        Cajas/Turnos
                    </button>
                </div>
            </header>

            {loading ? (
                <div className="flex-1 flex flex-col items-center justify-center min-h-[400px]">
                    <Loader2 className="animate-spin text-orange-500 mb-6" size={48} />
                    <p className="font-black uppercase text-[9px] md:text-[10px] tracking-[0.3em] text-slate-800 italic animate-pulse">Sincronizando equipo...</p>
                </div>
            ) : tab === 'TEAM' ? (
                <>
                    {/* Sección Equipo Dashboard */}
                    <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center bg-white p-4 md:p-6 rounded-[2.5rem] md:rounded-[3rem] border border-slate-100 shadow-sm gap-6 md:gap-4 transition-all hover:shadow-xl">
                        <div className="grid grid-cols-3 md:flex justify-around md:justify-start gap-4 md:gap-10 px-2">
                            {ROLES.map(r => (
                                <div key={r.value} className="text-center md:text-left">
                                    <p className="text-[8px] md:text-[9px] font-black uppercase text-slate-900 tracking-[0.2em] mb-1">{r.plural}</p>
                                    <p className="text-xl md:text-3xl font-black italic tracking-tighter text-slate-900 leading-none">{members.filter(m => m.role === r.value).length}</p>
                                </div>
                            ))}
                        </div>
                        <button
                            onClick={() => setShowNewForm(true)}
                            className="bg-slate-900 text-white px-8 md:px-10 py-4 md:py-5 rounded-2xl md:rounded-3xl font-black uppercase text-[10px] md:text-xs tracking-[0.2em] shadow-xl hover:bg-orange-600 transition-all flex items-center justify-center gap-3 active:scale-95 italic"
                        >
                            <PlusCircle size={20} className="shrink-0" /> ALTA DE PERSONAL
                        </button>
                    </div>

                    {user?.id && (
                        <form
                            className="flex flex-col sm:flex-row sm:items-center gap-3 bg-white p-4 md:px-6 rounded-[2rem] border border-slate-100"
                            onSubmit={async (e) => {
                                e.preventDefault();
                                if (!/^\d{4}$/.test(myPin)) return alert('El PIN debe ser numérico de 4 dígitos');
                                if (await handleSavePin(user.id, myPin)) setMyPin('');
                            }}
                        >
                            <span className="text-[10px] font-black uppercase tracking-widest text-slate-900">Mi PIN · {user.name}</span>
                            <input
                                type="password"
                                inputMode="numeric"
                                value={myPin}
                                onChange={(e) => setMyPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                placeholder="Nuevo PIN"
                                className="flex-1 bg-slate-50 rounded-2xl px-4 py-3 font-black text-center tracking-[0.5em] outline-none focus:ring-2 focus:ring-orange-500"
                            />
                            <button type="submit" className="px-6 py-3 rounded-2xl bg-slate-900 text-white font-black uppercase text-[10px] tracking-widest">
                                Cambiar
                            </button>
                        </form>
                    )}

                    {showNewForm && (
                        <div className="bg-white rounded-[2.5rem] md:rounded-[4rem] border-2 border-orange-400 shadow-2xl p-6 md:p-12 space-y-8 md:space-y-10 animate-in slide-in-from-top-6 flex flex-col relative overflow-hidden">
                            <div className="absolute top-0 right-0 w-32 h-32 bg-orange-500/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2" />

                            <div className="flex flex-col md:flex-row items-center justify-between gap-4 relative z-10">
                                <h2 className="text-2xl md:text-3xl font-black italic uppercase tracking-tighter text-slate-900">Configurar Nuevo Acceso</h2>
                                <button onClick={() => setShowNewForm(false)} className="px-4 py-2 bg-slate-50 text-slate-800 hover:text-red-500 rounded-xl transition-all text-[9px] font-black uppercase tracking-widest italic group">
                                    <span className="opacity-0 group-hover:opacity-100 transition-opacity">✕ </span>CANCELAR
                                </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5 md:gap-8 relative z-10">
                                <div className="sm:col-span-2 md:col-span-1">
                                    <label className="block text-[8px] md:text-[10px] font-black uppercase text-slate-800 tracking-widest mb-2 ml-1 italic">Nombre Completo</label>
                                    <input value={newMember.name} onChange={e => setNewMember(p => ({ ...p, name: e.target.value }))} className="w-full bg-slate-50 border-2 border-transparent focus:bg-white rounded-2xl px-5 py-4 font-bold text-xs md:text-sm outline-none focus:border-orange-500 transition-all shadow-sm" placeholder="Juan Pérez" />
                                </div>
                                <div>
                                    <label className="block text-[8px] md:text-[10px] font-black uppercase text-slate-800 tracking-widest mb-2 ml-1 italic">Email Corporativo</label>
                                    <input type="email" value={newMember.email} onChange={e => setNewMember(p => ({ ...p, email: e.target.value }))} className="w-full bg-slate-50 border-2 border-transparent focus:bg-white rounded-2xl px-5 py-4 font-bold text-xs md:text-sm outline-none focus:border-orange-500 transition-all shadow-sm" placeholder="juan@lomasrico.cl" />
                                </div>
                                <div>
                                    <label className="block text-[8px] md:text-[10px] font-black uppercase text-slate-800 tracking-widest mb-2 ml-1 italic">PIN Acceso (4 dígitos)</label>
                                    <input type="password" maxLength={4} value={newMember.pin} onChange={e => setNewMember(p => ({ ...p, pin: e.target.value }))} className="w-full bg-slate-50 border-2 border-transparent focus:bg-white rounded-2xl px-5 py-4 font-black text-lg md:text-xl outline-none focus:border-orange-500 tracking-[0.8em] text-center shadow-sm" placeholder="••••" />
                                </div>
                            </div>

                            <div className="relative z-10">
                                <label className="block text-[8px] md:text-[10px] font-black uppercase text-slate-800 tracking-widest mb-3 ml-1 italic">Asignar Perfil de Usuario</label>
                                <div className="flex flex-wrap gap-2 md:gap-4">
                                    {roleOptions.map(r => (
                                        <button key={r.value} onClick={() => setNewMember(p => ({ ...p, role: r.value, modules: r.value === 'DRIVER' ? ['driver'] : p.modules.filter(m => modulesForRole(r.value).some(rm => rm.id === m)) }))} className={`px-6 py-3 md:py-4 rounded-2xl text-[10px] md:text-xs font-black uppercase italic transition-all border-2 flex-1 md:flex-none ${newMember.role === r.value ? `${r.color} text-white border-transparent shadow-xl scale-105` : 'border-slate-100 bg-slate-50 text-slate-800 hover:border-slate-900 shadow-sm'}`}>{r.label}</button>
                                    ))}
                                </div>
                            </div>

                            <div className="relative z-10">
                                <div className="flex items-center justify-between mb-4 ml-1">
                                    <label className="block text-[8px] md:text-[10px] font-black uppercase text-slate-800 tracking-widest italic">Privilegios de Sistema</label>
                                    {newMember.role !== 'DRIVER' && (
                                        <div className="flex gap-4">
                                            <button onClick={() => setNewMember(p => ({ ...p, modules: modulesForRole(p.role).map(m => m.id) }))} className="text-[8px] md:text-[9px] font-black uppercase text-orange-600 hover:underline tracking-tighter">HABILITAR TODO</button>
                                            <button onClick={() => setNewMember(p => ({ ...p, modules: [] }))} className="text-[8px] md:text-[9px] font-black uppercase text-slate-800 hover:underline tracking-tighter">REINICIAR</button>
                                        </div>
                                    )}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {modulesForRole(newMember.role).map(mod => {
                                        const locked = newMember.role === 'DRIVER';
                                        const checked = locked || newMember.modules.includes(mod.id);
                                        return (
                                            <button key={mod.id} type="button" disabled={locked} onClick={() => toggleNewModule(mod.id)} className={`flex items-start gap-3 p-4 rounded-2xl border-2 transition-all text-left ${checked ? 'border-orange-400 bg-orange-50' : 'border-slate-50 bg-slate-50 hover:border-slate-200'} ${locked ? 'cursor-default' : ''}`}>
                                                <div className={`mt-0.5 shrink-0 transition-colors ${checked ? 'text-orange-500' : 'text-slate-300'}`}>{checked ? <CheckSquare size={18} /> : <Square size={18} />}</div>
                                                <span className={`text-[10px] md:text-xs font-black uppercase italic tracking-tighter leading-tight ${checked ? 'text-slate-900' : 'text-slate-800'}`}>{mod.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="flex justify-end pt-6 relative z-10">
                                <button onClick={handleCreate} disabled={creating} className="w-full md:w-auto flex items-center justify-center gap-4 bg-orange-500 text-white px-12 py-5 rounded-2xl font-black uppercase italic text-sm tracking-[0.2em] shadow-2xl shadow-orange-200 hover:bg-slate-900 transition-all active:scale-95 disabled:opacity-50">
                                    {creating ? <Loader2 size={24} className="animate-spin" /> : <ShieldCheck size={24} />} CONFIRMAR Y CREAR ACCESO
                                </button>
                            </div>
                        </div>
                    )}

                    <section className="space-y-4">
                        {members.length === 0 ? (
                            <div className="bg-white rounded-[3rem] border-4 border-dashed border-slate-100 p-16 md:p-24 text-center">
                                <Users size={48} className="text-slate-100 mx-auto mb-6" />
                                <p className="text-slate-800 font-black uppercase italic text-[11px] md:text-sm tracking-[0.4em]">Sin dotación asignada</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 gap-4">
                                {members.map(member => (
                                    <TeamMemberCard key={member.id} member={member} roleOptions={roleOptions} onDelete={handleDelete} onSaveModules={handleSaveModules} onSaveRole={handleSaveRole} onSavePin={handleSavePin} />
                                ))}
                            </div>
                        )}
                    </section>
                </>
            ) : (
                <>
                    <div className="bg-white p-4 md:px-5 md:py-4 rounded-2xl border border-slate-100 shadow-sm space-y-3">
                        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                            <div className="flex-1">
                                <label className="block text-[9px] font-black uppercase tracking-widest text-slate-500 mb-1">Desde</label>
                                <input type="date" value={shiftFrom} onChange={(e) => setShiftFrom(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-900" />
                            </div>
                            <div className="flex-1">
                                <label className="block text-[9px] font-black uppercase tracking-widest text-slate-500 mb-1">Hasta</label>
                                <input type="date" value={shiftTo} onChange={(e) => setShiftTo(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-900" />
                            </div>
                            <button
                                type="button"
                                onClick={loadData}
                                disabled={loading}
                                className="px-5 py-2.5 rounded-xl bg-slate-900 text-white font-black uppercase text-[10px] tracking-widest italic flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Buscar
                            </button>
                        </div>
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                            {shifts.filter((s) => s.status === 'OPEN').length} abiertos · {shifts.filter((s) => s.status === 'CLOSED').length} cerrados
                        </p>
                    </div>

                    <div className="space-y-2">
                        {shifts.length === 0 && !loading && (
                            <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-10 text-center text-xs font-bold uppercase tracking-widest text-slate-400">
                                Sin turnos en ese rango
                            </div>
                        )}
                        {shifts.map((shift) => {
                            const isOpen = shift.status === 'OPEN';
                            const openTime = new Date(shift.openingTime).toLocaleString('es-CL', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' });
                            const closeTime = shift.closingTime
                                ? new Date(shift.closingTime).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
                                : '—';
                            const summary = shift.cashSummary as {
                                expectedCash?: number;
                                salesCount?: number;
                                byMethod?: Record<string, number>;
                                tipsTotal?: number;
                                tipsCash?: number;
                                shippingTotal?: number;
                                courierPay?: number;
                                courierFree?: number;
                                expenses?: number;
                                withdrawals?: number;
                                refunds?: number;
                                cashierOwnCash?: number;
                                adminCashTotal?: number;
                                adminCashBySeller?: { id: string; name: string; count: number; total: number }[];
                                adminSalesTotal?: number;
                                adminSalesBySeller?: { id: string; name: string; count: number; total: number; byMethod: Record<string, number> }[];
                            } | undefined;
                            const systemValue = summary?.expectedCash != null
                                ? Number(summary.expectedCash)
                                : shift.systemAmount != null
                                    ? Number(shift.systemAmount)
                                    : Number(shift.startAmount ?? 0);
                            const diff = !isOpen && shift.endAmount != null ? Number(shift.endAmount) - systemValue : 0;
                            const methodRows = Object.entries(summary?.byMethod || {}).filter(([, v]) => Number(v) !== 0);
                            const salesCount = summary?.salesCount ?? (shift.transactions || []).filter((t: any) => t.type === 'SALE_INCOME').length;
                            const expanded = expandedShiftId === shift.id;

                            return (
                                <div key={shift.id} className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
                                    <button
                                        type="button"
                                        onClick={() => setExpandedShiftId(expanded ? null : shift.id)}
                                        className="w-full text-left px-4 py-3 md:px-5 md:py-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 hover:bg-slate-50/80 transition-colors"
                                    >
                                        <div className="min-w-[7rem] flex-1">
                                            <p className="font-black uppercase italic text-sm text-slate-900 tracking-tighter">
                                                {shift.cashier?.name?.split(' ')[0] || 'Caja'}
                                            </p>
                                            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                                                {openTime} → {closeTime} · {isOpen ? 'Abierto' : 'Cerrado'}
                                            </p>
                                        </div>
                                        <div className="text-[10px] font-black uppercase text-slate-600 tracking-widest">{salesCount} ventas</div>
                                        <div className="text-right">
                                            <p className="text-[9px] font-black uppercase text-slate-400 tracking-widest">Esperado</p>
                                            <p className="font-black text-sm text-slate-900">${systemValue.toLocaleString('es-CL')}</p>
                                        </div>
                                        {!isOpen && (
                                            <div className="text-right">
                                                <p className="text-[9px] font-black uppercase text-slate-400 tracking-widest">Contado</p>
                                                <p className="font-black text-sm text-slate-900">${Number(shift.endAmount || 0).toLocaleString('es-CL')}</p>
                                            </div>
                                        )}
                                        {!isOpen && (
                                            <div className={`font-black italic text-sm ${diff > 0 ? 'text-blue-600' : diff < 0 ? 'text-red-500' : 'text-green-600'}`}>
                                                {diff > 0 ? '+' : ''}{diff.toLocaleString('es-CL')}
                                            </div>
                                        )}
                                        <ChevronUp size={16} className={`text-slate-300 transition-transform ${expanded ? '' : 'rotate-180'}`} />
                                    </button>

                                    {expanded && (
                                        <div className="px-4 pb-4 md:px-5 md:pb-5 border-t border-slate-50 space-y-2 pt-3">
                                            <div className="flex justify-between text-xs font-black uppercase text-slate-700">
                                                <span>Efectivo inicial</span>
                                                <span>${Number(shift.startAmount || 0).toLocaleString('es-CL')}</span>
                                            </div>
                                            {methodRows.map(([method, total]) => (
                                                <div key={method}>
                                                    <div className="flex justify-between text-xs font-black uppercase text-slate-900">
                                                        <span>{METHOD_LABEL[method] || method}</span>
                                                        <span>${Number(total).toLocaleString('es-CL')}</span>
                                                    </div>
                                                    {method === 'CASH' && !!summary?.adminCashTotal && (
                                                        <div className="mt-1 mb-1 pl-2.5 border-l-2 border-orange-300 space-y-0.5">
                                                            {!!summary?.cashierOwnCash && (
                                                                <div className="flex justify-between text-[10px] font-bold uppercase text-slate-600">
                                                                    <span>↳ Cajera</span>
                                                                    <span>${Number(summary.cashierOwnCash).toLocaleString('es-CL')}</span>
                                                                </div>
                                                            )}
                                                            {(summary.adminCashBySeller || []).map((a) => (
                                                                <div key={a.id} className="flex justify-between text-[10px] font-black uppercase text-orange-700">
                                                                    <span>↳ {a.name} ({a.count})</span>
                                                                    <span>${Math.round(Number(a.total)).toLocaleString('es-CL')}</span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                            {!!summary?.adminSalesTotal && Number(summary.adminSalesTotal) > Number(summary?.adminCashTotal || 0) && (
                                                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                                                    <div className="flex justify-between text-[10px] font-black uppercase text-slate-700">
                                                        <span>Detalle total ventas de administradores</span>
                                                        <span>${Number(summary.adminSalesTotal).toLocaleString('es-CL')}</span>
                                                    </div>
                                                    {(summary.adminSalesBySeller || []).map((a) => (
                                                        <div key={a.id} className="flex flex-wrap justify-between gap-2 text-[10px] font-bold uppercase text-slate-600 pl-2">
                                                            <span>
                                                                · {a.name} ({a.count}){' '}
                                                                <span className="text-slate-500">
                                                                    ({Object.entries(a.byMethod || {})
                                                                        .filter(([, v]) => Number(v) > 0)
                                                                        .map(([m, v]) => `${METHOD_LABEL[m] || m} $${Math.round(Number(v)).toLocaleString('es-CL')}`)
                                                                        .join(' · ')})
                                                                </span>
                                                            </span>
                                                            <span className="font-black text-slate-800">${Math.round(Number(a.total)).toLocaleString('es-CL')}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                            {!!summary?.shippingTotal && (
                                                <div className="flex justify-between text-xs font-black uppercase text-sky-700 pt-2 border-t border-slate-100">
                                                    <span>Reparto cobrado</span>
                                                    <span>${Number(summary.shippingTotal).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.courierPay && (
                                                <div className="flex justify-between text-xs font-black uppercase text-sky-700">
                                                    <span>Pago repartidor</span>
                                                    <span>${Number(summary.courierPay).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.courierFree && (
                                                <div className="flex justify-between text-xs font-bold uppercase text-sky-600">
                                                    <span>Gratis al cliente</span>
                                                    <span>${Number(summary.courierFree).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.tipsTotal && (
                                                <div className="flex justify-between text-xs font-black uppercase text-emerald-700 pt-2 border-t border-slate-100">
                                                    <span>Propinas</span>
                                                    <span>${Number(summary.tipsTotal).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.tipsCash && (
                                                <div className="flex justify-between text-[10px] font-bold uppercase text-emerald-600/80 pl-2">
                                                    <span>↳ En efectivo (cajón)</span>
                                                    <span>${Number(summary.tipsCash).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.withdrawals && (
                                                <div className="space-y-0.5">
                                                    <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                                        <span>Retiros</span>
                                                        <span>-${Number(summary.withdrawals).toLocaleString('es-CL')}</span>
                                                    </div>
                                                    {(shift.transactions || [])
                                                        .filter((t: any) => t.type === 'WITHDRAWAL')
                                                        .map((w: any) => (
                                                            <div key={w.id} className="flex justify-between text-[10px] font-bold uppercase text-red-600/80 pl-2">
                                                                <span>
                                                                    · {w.description || 'Retiro'}{' '}
                                                                    ({new Date(w.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })})
                                                                </span>
                                                                <span>-${Number(w.amount).toLocaleString('es-CL')}</span>
                                                            </div>
                                                        ))}
                                                </div>
                                            )}
                                            {!!summary?.expenses && (
                                                <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                                    <span>Gastos</span>
                                                    <span>-${Number(summary.expenses).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {!!summary?.refunds && (
                                                <div className="flex justify-between text-xs font-black uppercase text-red-600">
                                                    <span>Devoluciones</span>
                                                    <span>-${Number(summary.refunds).toLocaleString('es-CL')}</span>
                                                </div>
                                            )}
                                            {shift.note && (
                                                <p className="text-[11px] font-bold text-slate-500 italic pt-2 border-t border-slate-50">"{shift.note}"</p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
}
