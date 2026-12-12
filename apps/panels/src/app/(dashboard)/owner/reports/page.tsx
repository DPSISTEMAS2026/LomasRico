'use client';

import { useState, useEffect } from 'react';
import {
    BarChart3, Calendar, Download, TrendingUp, DollarSign,
    Package, AlertTriangle, CreditCard, Clock, Loader2,
    Flame, ShoppingBag, ArrowUpRight, ArrowDownRight, Zap,
    Trophy, AlertCircle
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { API_URL } from '../../../../services/api';
import { authFetch } from '../../../../services/authFetch';
import { isModulePaused } from '../../../../config/features';
import { paymentMethodLabel, isFoodPaymentMethod } from '@lomasrico/shared-types';

// Dynamic imports for charts
const ResponsiveContainer = dynamic(() => import('recharts').then(mod => mod.ResponsiveContainer), { ssr: false });
const BarChart = dynamic(() => import('recharts').then(mod => mod.BarChart), { ssr: false });
const Bar = dynamic(() => import('recharts').then(mod => mod.Bar), { ssr: false });
const XAxis = dynamic(() => import('recharts').then(mod => mod.XAxis), { ssr: false });
const YAxis = dynamic(() => import('recharts').then(mod => mod.YAxis), { ssr: false });
const CartesianGrid = dynamic(() => import('recharts').then(mod => mod.CartesianGrid), { ssr: false });
const Tooltip = dynamic(() => import('recharts').then(mod => mod.Tooltip), { ssr: false });
const PieChart = dynamic(() => import('recharts').then(mod => mod.PieChart), { ssr: false });
const Pie = dynamic(() => import('recharts').then(mod => mod.Pie), { ssr: false });
const Cell = dynamic(() => import('recharts').then(mod => mod.Cell), { ssr: false });

const CHANNEL_COLORS: Record<string, { bg: string, text: string, fill: string, label: string }> = {
    POS: { bg: 'bg-blue-500', text: 'text-blue-600', fill: '#3b82f6', label: '🖥️ POS' },
    SALON: { bg: 'bg-orange-500', text: 'text-orange-600', fill: '#f97316', label: '🍽️ Salón' },
    UBER_EATS: { bg: 'bg-green-500', text: 'text-green-600', fill: '#22c55e', label: '🟢 Uber Eats' },
    PEDIDOS_YA: { bg: 'bg-red-500', text: 'text-red-600', fill: '#ef4444', label: '🔴 PedidosYa' },
    WEB: { bg: 'bg-purple-500', text: 'text-purple-600', fill: '#a855f7', label: '🌐 Web' },
    WHATSAPP: { bg: 'bg-emerald-500', text: 'text-emerald-600', fill: '#10b981', label: '💬 WhatsApp' },
};

const PAYMENT_LOGOS: Record<string, string> = {
    MP: '/assets/mercadopago/horizontal.svg',
    MERCADO_PAGO: '/assets/mercadopago/horizontal.svg',
    EDENRED: '/assets/alimentacion/edenred.png',
    PLUXEE: '/assets/alimentacion/pluxee.svg',
    JUNAEB: '/assets/alimentacion/junaeb.png',
    FOOD_CARD: '/assets/alimentacion/cobra.svg',
};

export default function ReportsPage() {
    const [sales, setSales] = useState<any[]>([]);
    const [dashboard, setDashboard] = useState<any>(null);
    const [report, setReport] = useState<any>(null);
    const [topProducts, setTopProducts] = useState<any[]>([]);
    const [inventory, setInventory] = useState<any[]>([]);
    const [tips, setTips] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState<'week' | 'channels' | 'top' | 'sales' | 'tips'>('week');
    const [salesScope, setSalesScope] = useState<'today' | 'all'>('today');
    const [salesOnlyCash, setSalesOnlyCash] = useState(false);
    const [salesOnlyAdmins, setSalesOnlyAdmins] = useState(false);

    useEffect(() => { loadAll(); }, []);

    const loadAll = async () => {
        try {
            const [salesRes, dashRes, reportRes, topRes, invRes, tipsRes] = await Promise.all([
                authFetch(`${API_URL}/sales`),
                authFetch(`${API_URL}/stats/dashboard`),
                authFetch(`${API_URL}/stats/report`),
                authFetch(`${API_URL}/stats/top-products`),
                isModulePaused('inventory') ? Promise.resolve({ ok: false } as Response) : authFetch(`${API_URL}/inventory`),
                authFetch(`${API_URL}/stats/tips?days=30`),
            ]);
            if (salesRes.ok) setSales(await salesRes.json());
            if (dashRes.ok) setDashboard(await dashRes.json());
            if (reportRes.ok) setReport(await reportRes.json());
            if (topRes.ok) setTopProducts(await topRes.json());
            if (invRes.ok) setInventory(await invRes.json());
            if (tipsRes.ok) setTips(await tipsRes.json());
        } catch (e) { console.error(e); }
        finally { setLoading(false); }
    };

    const exportCsv = () => {
        const rows = [
            ['codigo', 'canal', 'vendedor', 'total', 'pago', 'estado', 'fecha'],
            ...sales.slice(0, 500).map((s: any) => {
                const seller = s.shippingData?.soldBy?.name || s.shift?.cashier?.name || (s.channel === 'WEB' ? 'Web' : '');
                return [
                    s.code || '',
                    s.channel || '',
                    seller,
                    String(s.total ?? ''),
                    s.paymentMethod || '',
                    s.status || '',
                    s.createdAt ? new Date(s.createdAt).toISOString() : '',
                ];
            }),
        ];
        const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `reportes-lomasrico-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const totalRevenue = Number(report?.monthTotal || 0);
    const ticketCount = Number(report?.monthCount || 0);
    const avgTicket = Number(report?.avgTicket || 0);
    const dailyData: { name: string; total: number }[] = report?.days || [];
    const channelData = report?.byChannel || [];
    const paymentData: { method: string; total: number; count: number }[] = report?.byPayment || [];

    // Low stock items
    const lowStockItems = inventory.filter(i =>
        i.isActive !== false && (i.currentStock || 0) < (i.minStockThreshold || 10)
    ).sort((a, b) => (a.currentStock || 0) - (b.currentStock || 0)).slice(0, 8);

    // Stock valorizado
    const totalStockValue = inventory.reduce((a, i) =>
        a + ((i.currentStock || 0) * (i.costPerUnit || 0)), 0
    );

    if (loading) return (
        <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
            <Loader2 className="animate-spin text-orange-500 mb-4" size={48} />
            <p className="font-black uppercase text-xs tracking-widest text-slate-800 italic">Generando Auditoría...</p>
        </div>
    );

    const reportTabs = [
        { key: 'week' as const, short: '7d', full: '7 días' },
        { key: 'channels' as const, short: 'Canal', full: 'Canales' },
        { key: 'top' as const, short: 'Top', full: 'Top' },
        { key: 'sales' as const, short: 'Ventas', full: 'Ventas' },
        { key: 'tips' as const, short: 'Tips', full: 'Propinas' },
    ];

    return (
        <div className="space-y-4 md:space-y-6 animate-in fade-in duration-700 pb-10 min-w-0 overflow-x-hidden">
            <header className="flex items-center justify-between gap-3">
                <div className="min-w-0 pl-14 lg:pl-0 text-right lg:text-left">
                    <h1 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase leading-none text-slate-900">
                        Reportes
                    </h1>
                </div>
                <button onClick={exportCsv}
                    className="shrink-0 px-3 py-2.5 md:px-6 md:py-3 bg-slate-900 text-white rounded-xl md:rounded-2xl flex items-center gap-2 font-black text-[10px] uppercase tracking-widest">
                    <Download size={14} /> <span className="hidden sm:inline">Exportar</span>
                </button>
            </header>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 md:gap-4">
                <KpiCard title="Ventas Hoy" value={`$${Number(dashboard?.sales?.today || 0).toLocaleString('es-CL')}`} icon={<DollarSign />}
                    trend={dashboard?.sales?.trend} highlight />
                <KpiCard title="Ventas Mes" value={`$${Number(dashboard?.sales?.month || 0).toLocaleString('es-CL')}`} icon={<BarChart3 />} />
                <KpiCard title="Tickets Mes" value={ticketCount.toString()} icon={<CreditCard />} />
                <KpiCard title="Ticket Promedio" value={`$${Math.round(avgTicket).toLocaleString('es-CL')}`} icon={<TrendingUp />} />
                {!isModulePaused('inventory') && (
                <KpiCard title="Stock Valorizado" value={`$${Math.round(totalStockValue).toLocaleString('es-CL')}`} icon={<Package />} />
                )}
            </div>

            <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 rounded-2xl">
                {reportTabs.map((t) => (
                    <button
                        key={t.key}
                        type="button"
                        onClick={() => {
                            setTab(t.key);
                        }}
                        className={`py-2 rounded-xl font-black uppercase italic text-[9px] md:text-xs tracking-tight min-w-0 ${tab === t.key ? 'bg-slate-900 text-white shadow-lg' : 'text-slate-800'}`}
                    >
                        <span className="md:hidden">{t.short}</span>
                        <span className="hidden md:inline">{t.full}</span>
                    </button>
                ))}
            </div>

            {tab === 'week' && (
                <div className="bg-white p-5 md:p-8 rounded-3xl shadow-sm border border-slate-100 border-b-4 border-b-slate-900 min-w-0">
                    <div className="flex justify-between items-center mb-6">
                        <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900">Ingresos 7 Días</h3>
                        <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                            <span className="text-[9px] font-black uppercase text-slate-800 tracking-widest italic">Live</span>
                        </div>
                    </div>
                    <div className="h-[220px] md:h-[300px] w-full min-w-0 max-w-full overflow-hidden">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={dailyData}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                <XAxis dataKey="name" axisLine={false} tickLine={false}
                                    tick={{ fontSize: 9, fontWeight: 900, fill: '#94a3b8' }} dy={10} />
                                <YAxis axisLine={false} tickLine={false}
                                    tick={{ fontSize: 9, fontWeight: 900, fill: '#94a3b8' }}
                                    tickFormatter={(v) => v >= 1000 ? `$${v / 1000}k` : `$${v}`} />
                                <Tooltip cursor={{ fill: '#f8fafc' }}
                                    contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 10px 25px rgb(0 0 0 / 0.1)', padding: '12px' }}
                                    formatter={(v: any) => [`$${Number(v).toLocaleString('es-CL')}`, 'Venta']} />
                                <Bar dataKey="total" fill="#f97316" radius={[8, 8, 4, 4]} barSize={28} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}

            {tab === 'channels' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
                    <div className="bg-slate-900 text-white p-6 md:p-8 rounded-3xl shadow-xl border-b-4 border-b-orange-500 flex flex-col">
                        <h3 className="text-lg font-black italic tracking-tighter uppercase mb-6">Ventas por <span className="text-orange-400">Canal</span></h3>
                        <div className="space-y-3 flex-1">
                            {channelData.length === 0 && <p className="text-white text-xs italic">Sin datos de canales</p>}
                            {channelData.map((ch: any) => {
                                const cfg = CHANNEL_COLORS[ch.channel] || { bg: 'bg-slate-500', text: 'text-slate-800', fill: '#64748b', label: ch.channel };
                                const chTotal = Number(ch._sum?.total || 0);
                                const pct = totalRevenue > 0 ? (chTotal / totalRevenue * 100) : 0;
                                return (
                                    <div key={ch.channel} className="bg-white/5 rounded-2xl p-4 border border-white/5">
                                        <div className="flex justify-between items-center mb-2">
                                            <span className="text-xs font-black uppercase italic">{cfg.label}</span>
                                            <span className="text-orange-400 font-black text-sm italic">${chTotal.toLocaleString('es-CL')}</span>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <div className="flex-1 h-2 bg-white/10 rounded-full overflow-hidden">
                                                <div className={`h-full rounded-full ${cfg.bg}`} style={{ width: `${Math.max(pct, 2)}%` }} />
                                            </div>
                                            <span className="text-[10px] font-black text-white w-10 text-right">{pct.toFixed(0)}%</span>
                                        </div>
                                        <p className="text-[9px] font-bold text-white mt-1">{ch._count?.id || 0} pedidos</p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 border-b-4 border-b-orange-500 flex flex-col">
                        <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900 mb-6">
                            Ventas por <span className="text-orange-500">medio de pago</span>
                        </h3>
                        <div className="space-y-3 flex-1">
                            {paymentData.length === 0 && <p className="text-slate-800 text-xs italic">Sin datos de medios de pago</p>}
                            {paymentData.map((pm) => {
                                const pct = totalRevenue > 0 ? (pm.total / totalRevenue * 100) : 0;
                                const logo = PAYMENT_LOGOS[pm.method];
                                const food = isFoodPaymentMethod(pm.method);
                                return (
                                    <div key={pm.method} className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
                                        <div className="flex justify-between items-center mb-2 gap-3">
                                            <div className="flex items-center gap-2 min-w-0">
                                                {logo && (
                                                    <img src={logo} alt="" className="h-6 w-auto max-w-[72px] object-contain shrink-0" />
                                                )}
                                                <span className={`text-xs font-black uppercase italic truncate ${food ? 'text-orange-600' : 'text-slate-900'}`}>
                                                    {paymentMethodLabel(pm.method)}
                                                </span>
                                            </div>
                                            <span className="text-orange-500 font-black text-sm italic shrink-0">${pm.total.toLocaleString('es-CL')}</span>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                                                <div className={`h-full rounded-full ${food ? 'bg-orange-500' : 'bg-slate-800'}`} style={{ width: `${Math.max(pct, 2)}%` }} />
                                            </div>
                                            <span className="text-[10px] font-black text-slate-800 w-10 text-right">{pct.toFixed(0)}%</span>
                                        </div>
                                        <p className="text-[9px] font-bold text-slate-800 mt-1">{pm.count} pedidos</p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            {tab === 'top' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
                <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 border-b-4 border-b-orange-500">
                    <div className="flex items-center gap-3 mb-6">
                        <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center">
                            <Trophy size={18} className="text-orange-500" />
                        </div>
                        <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900">Top 5 Productos</h3>
                    </div>
                    <div className="space-y-3">
                        {topProducts.length === 0 && <p className="text-slate-800 text-xs italic font-bold">Sin datos de productos</p>}
                        {topProducts.map((p: any, i: number) => {
                            const maxQty = topProducts[0]?.quantity || 1;
                            const pct = (p.quantity / maxQty) * 100;
                            const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
                            return (
                                <div key={i} className="group">
                                    <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-lg">{medals[i]}</span>
                                            <span className="font-black text-sm uppercase italic tracking-tight text-slate-900 truncate">{p.name}</span>
                                        </div>
                                        <span className="font-black text-orange-500 text-sm italic shrink-0 ml-2">{p.quantity} un</span>
                                    </div>
                                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                        <div className="h-full bg-gradient-to-r from-orange-400 to-orange-500 rounded-full transition-all duration-700"
                                            style={{ width: `${pct}%` }} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* Low Stock Alerts */}
                {!isModulePaused('inventory') && (
                <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 border-b-4 border-b-red-500">
                    <div className="flex items-center justify-between mb-6">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-red-100 rounded-xl flex items-center justify-center">
                                <AlertCircle size={18} className="text-red-500" />
                            </div>
                            <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900">Alertas Stock</h3>
                        </div>
                        <span className="bg-red-500 text-white px-3 py-1 rounded-full text-[10px] font-black">{lowStockItems.length}</span>
                    </div>
                    <div className="space-y-2 max-h-[300px] overflow-y-auto">
                        {lowStockItems.length === 0 && (
                            <div className="text-center py-8">
                                <span className="text-3xl">✅</span>
                                <p className="text-sm font-black text-green-600 uppercase italic mt-2">Stock OK</p>
                                <p className="text-[10px] text-slate-800 font-bold">Todos los insumos por encima del mínimo</p>
                            </div>
                        )}
                        {lowStockItems.map((item: any) => {
                            const threshold = item.minStockThreshold || 10;
                            const pct = Math.min(((item.currentStock || 0) / threshold) * 100, 100);
                            const isCritical = pct < 25;
                            return (
                                <div key={item.id} className={`flex items-center gap-3 p-3 rounded-xl border ${isCritical ? 'bg-red-50 border-red-100' : 'bg-orange-50 border-orange-100'}`}>
                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-[9px] font-black text-white ${isCritical ? 'bg-red-500' : 'bg-orange-400'}`}>
                                        {item.category?.substring(0, 3) || '???'}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className="font-black text-xs uppercase italic tracking-tight text-slate-900 truncate">{item.name}</p>
                                        <div className="flex items-center gap-2 mt-1">
                                            <div className="flex-1 h-1.5 bg-white rounded-full overflow-hidden">
                                                <div className={`h-full rounded-full ${isCritical ? 'bg-red-500' : 'bg-orange-400'}`} style={{ width: `${pct}%` }} />
                                            </div>
                                            <span className="text-[9px] font-black text-slate-900">{item.currentStock || 0}/{threshold} {item.unit}</span>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
                )}
            </div>
            )}

            {tab === 'sales' && (() => {
                const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
                const saleSellerInfo = (sale: any) => {
                    const soldBy = sale.shippingData && typeof sale.shippingData === 'object' ? sale.shippingData.soldBy : null;
                    if (soldBy?.name) {
                        const isAdmin = soldBy.role === 'OWNER' || soldBy.role === 'ADMIN';
                        return { name: String(soldBy.name), isAdmin };
                    }
                    const shiftCashier = sale.shift?.cashier;
                    if (shiftCashier?.name) {
                        const isAdmin = shiftCashier.role === 'OWNER' || shiftCashier.role === 'ADMIN';
                        return { name: String(shiftCashier.name), isAdmin };
                    }
                    return { name: sale.channel === 'WEB' ? 'Web' : '—', isAdmin: false };
                };
                const scopedSales = sales.filter((s) => {
                    if (salesScope === 'today') {
                        const ymd = s.createdAt ? new Date(s.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) : '';
                        if (ymd !== todayYmd) return false;
                    }
                    return true;
                });
                const approvedScoped = scopedSales.filter((s) => s.status !== 'CANCELLED' && s.paymentStatus === 'APPROVED');
                const cashCashierTotal = approvedScoped
                    .filter((s) => s.paymentMethod === 'CASH' && !saleSellerInfo(s).isAdmin)
                    .reduce((sum, s) => sum + Number(s.total || 0), 0);
                const adminCashByName = new Map<string, number>();
                for (const s of approvedScoped) {
                    if (s.paymentMethod !== 'CASH') continue;
                    const info = saleSellerInfo(s);
                    if (!info.isAdmin) continue;
                    adminCashByName.set(info.name, (adminCashByName.get(info.name) || 0) + Number(s.total || 0));
                }
                const adminCashSum = [...adminCashByName.values()].reduce((a, b) => a + b, 0);

                const filteredSales = scopedSales.filter((s) => {
                    if (salesOnlyCash && s.paymentMethod !== 'CASH') return false;
                    if (salesOnlyAdmins && !saleSellerInfo(s).isAdmin) return false;
                    return true;
                });

                return (
            <section className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden min-w-0 border-b-4 border-b-slate-900">
                <div className="p-5 md:p-8 border-b border-slate-100 space-y-4">
                    <div className="flex flex-wrap justify-between items-center gap-3">
                        <div>
                            <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900">
                                Detalle de Ventas {salesScope === 'today' ? '(Hoy)' : '(Últimas 200)'}
                            </h3>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mt-0.5">
                                {filteredSales.length} registros · separa efectivo de cajera y ventas de administradores
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => setSalesScope('today')}
                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider ${salesScope === 'today' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                            >
                                Hoy
                            </button>
                            <button
                                type="button"
                                onClick={() => setSalesScope('all')}
                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider ${salesScope === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
                            >
                                Todas
                            </button>
                            <button
                                type="button"
                                onClick={() => setSalesOnlyCash((v) => !v)}
                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border ${salesOnlyCash ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-200'}`}
                            >
                                Solo Efectivo
                            </button>
                            <button
                                type="button"
                                onClick={() => setSalesOnlyAdmins((v) => !v)}
                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border ${salesOnlyAdmins ? 'bg-orange-500 text-white border-orange-500' : 'bg-white text-slate-700 border-slate-200'}`}
                            >
                                Solo Admins
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="bg-slate-50 rounded-2xl px-4 py-3 border border-slate-100">
                            <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">Efectivo Cajera</p>
                            <p className="text-lg font-black italic text-emerald-700">${cashCashierTotal.toLocaleString('es-CL')}</p>
                        </div>
                        <div className="bg-orange-50/70 rounded-2xl px-4 py-3 border border-orange-100">
                            <p className="text-[9px] font-black uppercase tracking-widest text-orange-700">Efectivo Admins</p>
                            <p className="text-lg font-black italic text-orange-700">${adminCashSum.toLocaleString('es-CL')}</p>
                            {adminCashByName.size > 0 && (
                                <p className="text-[10px] font-bold text-orange-800/90 mt-0.5 truncate">
                                    {[...adminCashByName.entries()].map(([n, t]) => `${n}: $${t.toLocaleString('es-CL')}`).join(' · ')}
                                </p>
                            )}
                        </div>
                        <div className="bg-slate-900 text-white rounded-2xl px-4 py-3">
                            <p className="text-[9px] font-black uppercase tracking-widest text-slate-300">Efectivo Total {salesScope === 'today' ? 'Hoy' : 'Período'}</p>
                            <p className="text-lg font-black italic text-white">${(cashCashierTotal + adminCashSum).toLocaleString('es-CL')}</p>
                        </div>
                    </div>
                </div>

                <div className="overflow-x-auto min-w-0 max-w-full">
                    <table className="w-full text-left min-w-[700px]">
                        <thead className="bg-slate-50/50">
                            <tr className="text-[9px] font-black uppercase tracking-[0.15em] text-slate-800 italic">
                                <th className="px-6 py-4">Código</th>
                                <th className="px-4 py-4">Fecha</th>
                                <th className="px-4 py-4">Vendedor</th>
                                <th className="px-4 py-4 text-center">Canal</th>
                                <th className="px-4 py-4 text-center">Pago</th>
                                <th className="px-4 py-4 text-center">Estado</th>
                                <th className="px-6 py-4 text-right">Total</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {filteredSales.length === 0 && (
                                <tr>
                                    <td colSpan={7} className="px-6 py-10 text-center text-xs font-bold uppercase tracking-widest text-slate-400">
                                        Sin ventas con esos filtros
                                    </td>
                                </tr>
                            )}
                            {filteredSales.map((sale) => {
                                const chCfg = CHANNEL_COLORS[sale.channel] || { bg: 'bg-slate-400', label: sale.channel };
                                const seller = saleSellerInfo(sale);
                                const statusColors: Record<string, string> = {
                                    COMPLETED: 'bg-green-100 text-green-700',
                                    DELIVERED: 'bg-green-100 text-green-700',
                                    PREPARING: 'bg-blue-100 text-blue-700',
                                    WAITING: 'bg-orange-100 text-orange-700',
                                    CANCELLED: 'bg-red-100 text-red-700',
                                    PENDING: 'bg-yellow-100 text-yellow-700',
                                };
                                return (
                                    <tr key={sale.id} className="group hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-3.5">
                                            <p className="font-black italic text-sm tracking-tighter text-slate-900 uppercase">{sale.code || `#${sale.id.slice(0, 6)}`}</p>
                                        </td>
                                        <td className="px-4 py-3.5">
                                            <p className="text-xs font-bold text-slate-900 italic">{new Date(sale.createdAt).toLocaleDateString('es-CL')}</p>
                                            <p className="text-[9px] font-bold text-slate-600">{new Date(sale.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</p>
                                        </td>
                                        <td className="px-4 py-3.5">
                                            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                                seller.isAdmin
                                                    ? 'bg-orange-100 text-orange-800 border border-orange-200'
                                                    : 'bg-slate-100 text-slate-700'
                                            }`}>
                                                {seller.name}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3.5 text-center">
                                            <span className={`px-3 py-1 rounded-full text-[8px] font-black uppercase italic tracking-wider ${
                                                sale.channel === 'UBER_EATS' ? 'bg-green-100 text-green-700' :
                                                sale.channel === 'PEDIDOS_YA' ? 'bg-red-100 text-red-700' :
                                                sale.channel === 'POS' ? 'bg-blue-100 text-blue-700' :
                                                'bg-purple-100 text-purple-700'
                                            }`}>{chCfg.label}</span>
                                        </td>
                                        <td className="px-4 py-3.5 text-center">
                                            <span className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-full text-[8px] font-black uppercase italic tracking-wider ${
                                                isFoodPaymentMethod(sale.paymentMethod) ? 'bg-orange-50 text-orange-700' :
                                                ['MERCADO_PAGO', 'MP', 'TUU', 'DEBIT', 'CREDIT'].includes(sale.paymentMethod) ? 'bg-indigo-50 text-indigo-700' :
                                                sale.paymentMethod === 'CASH' ? 'bg-emerald-50 text-emerald-700' :
                                                'bg-slate-100 text-slate-600'
                                            }`}>
                                                {PAYMENT_LOGOS[sale.paymentMethod] && (
                                                    <img src={PAYMENT_LOGOS[sale.paymentMethod]} alt="" className="h-3.5 w-auto max-w-[36px] object-contain" />
                                                )}
                                                {paymentMethodLabel(sale.paymentMethod)}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3.5 text-center">
                                            <span className={`px-3 py-1 rounded-full text-[8px] font-black uppercase ${statusColors[sale.status] || 'bg-slate-100 text-slate-500'}`}>
                                                {sale.status}
                                            </span>
                                        </td>
                                        <td className="px-6 py-3.5 text-right">
                                            <p className="text-base font-black italic tracking-tighter text-slate-900 group-hover:text-orange-500 transition-colors">
                                                ${Number(sale.total).toLocaleString('es-CL')}
                                            </p>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </section>
                );
            })()}

            {tab === 'tips' && (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-800">Propinas 30d</p>
                            <p className="text-3xl font-black italic tracking-tighter text-slate-900 mt-1">
                                ${Number(tips?.tipsTotal || 0).toLocaleString('es-CL')}
                            </p>
                        </div>
                        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-800">Cuentas con tip</p>
                            <p className="text-3xl font-black italic tracking-tighter text-slate-900 mt-1">{tips?.tipCount || 0}</p>
                        </div>
                    </div>
                    <div className="bg-white p-5 md:p-8 rounded-3xl border border-slate-100 shadow-sm">
                        <h3 className="text-lg font-black italic tracking-tighter uppercase text-slate-900 mb-4">Por garzón</h3>
                        <div className="space-y-2">
                            {!(tips?.byWaiter || []).length && (
                                <p className="text-xs font-bold text-slate-800 italic">Aún no hay propinas registradas. Se guardan al cobrar en salón.</p>
                            )}
                            {(tips?.byWaiter || []).map((w: any) => (
                                <div key={w.waiterId || w.waiterName} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50">
                                    <div>
                                        <p className="font-black uppercase italic text-sm text-slate-900">{w.waiterName}</p>
                                        <p className="text-[10px] font-bold text-slate-800">{w.count} propinas</p>
                                    </div>
                                    <p className="font-black italic text-emerald-600">${Number(w.tips).toLocaleString('es-CL')}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function KpiCard({ title, value, icon, trend, highlight }: { title: string, value: string, icon: any, trend?: string, highlight?: boolean }) {
    const trendNum = parseFloat(trend || '0');
    const isPositive = trendNum >= 0;
    return (
        <div className={`p-5 md:p-6 rounded-2xl border shadow-sm transition-all duration-300 group hover:-translate-y-1 ${
            highlight ? 'bg-orange-500 border-orange-400 text-white col-span-2 sm:col-span-1' : 'bg-white border-slate-100 hover:border-slate-300'
        }`}>
            <div className="flex justify-between items-start mb-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                    highlight ? 'bg-white/20 text-white' : 'bg-slate-50 text-slate-300 group-hover:bg-slate-900 group-hover:text-white'
                }`}>
                    <div className="scale-75">{icon}</div>
                </div>
                {trend && (
                    <div className={`flex items-center gap-0.5 px-2 py-1 rounded-full text-[9px] font-black ${
                        highlight ? 'bg-white/20' :
                        isPositive ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-500'
                    }`}>
                        {isPositive ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
                        {Math.abs(trendNum).toFixed(0)}%
                    </div>
                )}
            </div>
            <p className={`text-[8px] font-black uppercase tracking-widest italic ${highlight ? 'text-white' : 'text-slate-900'}`}>{title}</p>
            <h3 className="text-xl md:text-2xl font-black italic tracking-tighter leading-none mt-1">{value}</h3>
        </div>
    );
}
