'use client';

import { useState, useEffect } from 'react';
import {
    Image as ImageIcon, Trash2, PlusCircle, Loader2, Clock,
    Percent, DollarSign, Truck, Package, Calendar, ToggleLeft,
    ToggleRight, Edit, X, Save, Megaphone, Monitor, Smartphone, Tag, AlertTriangle,
} from 'lucide-react';
import { uploadMedia } from '../../../../services/media';
import { API_URL } from '../../../../services/api';
import { authFetch } from '../../../../services/authFetch';

interface Promotion {
    id: string;
    code: string;
    title: string;
    description?: string;
    discountType: string;
    discountValue: number;
    isActive: boolean;
    startDate?: string;
    endDate?: string;
    activeDays?: string;
    startTime?: string;
    endTime?: string;
    minOrderAmount?: number;
    maxUses?: number;
    currentUses?: number;
    targetProductId?: string;
    bannerImageKey?: string;
    bannerImageUrl?: string;
    bannerDesktopUrl?: string;
    bannerMobileUrl?: string;
}

interface PromotionForm {
    code: string;
    title: string;
    description: string;
    hasCoupon: boolean;
    discountType: string;
    discountValue: number;
    isActive: boolean;
    startDate: string;
    endDate: string;
    activeDays: string[];
    startTime: string;
    endTime: string;
    minOrderAmount: number;
    maxUses: number;
    targetProductId: string;
    bannerImageKey: string;
    bannerImageUrl: string;
    bannerDesktopUrl: string;
    bannerMobileUrl: string;
}

interface ImageInfo {
    width: number;
    height: number;
    warning?: string;
}

interface SimpleProduct {
    id: string;
    name: string;
}

const DISCOUNT_TYPES = [
    { value: 'PERCENT', label: '% Descuento', icon: Percent },
    { value: 'FIXED', label: '$ Monto fijo', icon: DollarSign },
    { value: 'FREE_SHIPPING', label: 'Envío gratis', icon: Truck },
    { value: 'ITEM_DISCOUNT', label: '$ Dcto en producto', icon: Package },
];

const DAYS = [
    { id: 'MONDAY', label: 'Lun' },
    { id: 'TUESDAY', label: 'Mar' },
    { id: 'WEDNESDAY', label: 'Mié' },
    { id: 'THURSDAY', label: 'Jue' },
    { id: 'FRIDAY', label: 'Vie' },
    { id: 'SATURDAY', label: 'Sáb' },
    { id: 'SUNDAY', label: 'Dom' },
];

const DAY_LABEL: Record<string, string> = Object.fromEntries(DAYS.map((d) => [d.id, d.label]));

const BANNER_SPEC = {
    desktop: {
        title: 'Banner Web (PC)',
        dimensions: '1920 × 600 px (proporción 3:1)',
        formats: 'JPG, PNG o WebP · Máx. 10 MB',
        idealRatio: 3,
    },
    mobile: {
        title: 'Banner Celular (Móvil)',
        dimensions: '900 × 600 px o 600 × 400 px (proporción 3:2)',
        formats: 'JPG, PNG o WebP · Máx. 10 MB',
        idealRatio: 1.5,
    },
} as const;

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            const dims = { width: img.naturalWidth, height: img.naturalHeight };
            URL.revokeObjectURL(objectUrl);
            resolve(dims);
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
        };
        img.src = objectUrl;
    });
}

function promoHasCoupon(promo: Promotion): boolean {
    if (String(promo.code || '').startsWith('BANNER_')) return false;
    return Number(promo.discountValue) > 0 || promo.discountType === 'FREE_SHIPPING';
}

function parseDays(raw?: string): string[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function promoScheduleState(promo: Promotion) {
    const expired = Boolean(promo.endDate && new Date(promo.endDate).toISOString().slice(0, 10) < new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }));
    const exhausted = Boolean(promo.maxUses && (promo.currentUses ?? 0) >= promo.maxUses);
    if (expired) return { label: 'Expirado', color: 'text-red-500', inactive: true };
    if (exhausted) return { label: 'Agotado', color: 'text-red-500', inactive: true };
    if (promo.isActive) return { label: 'Activo', color: 'text-emerald-600', inactive: false };
    return { label: 'Pausado', color: 'text-slate-500', inactive: true };
}

export default function MarketingPage() {
    const [promos, setPromos] = useState<Promotion[]>([]);
    const [products, setProducts] = useState<SimpleProduct[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editing, setEditing] = useState<Promotion | null>(null);
    const [successMsg, setSuccessMsg] = useState('');
    const [saving, setSaving] = useState(false);

    const [uploadingDesktop, setUploadingDesktop] = useState(false);
    const [uploadingMobile, setUploadingMobile] = useState(false);
    const [desktopInfo, setDesktopInfo] = useState<ImageInfo | null>(null);
    const [mobileInfo, setMobileInfo] = useState<ImageInfo | null>(null);

    const emptyForm: PromotionForm = {
        code: '',
        title: '',
        description: '',
        hasCoupon: true,
        discountType: 'PERCENT',
        discountValue: 10,
        isActive: true,
        startDate: '',
        endDate: '',
        activeDays: [],
        startTime: '',
        endTime: '',
        minOrderAmount: 0,
        maxUses: 0,
        targetProductId: '',
        bannerImageKey: '',
        bannerImageUrl: '',
        bannerDesktopUrl: '',
        bannerMobileUrl: '',
    };
    const [form, setForm] = useState<PromotionForm>(emptyForm);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        setLoading(true);
        try {
            const [promosRes, prodsRes] = await Promise.all([
                authFetch(`${API_URL}/promotions`),
                authFetch(`${API_URL}/products`),
            ]);
            if (promosRes.ok) setPromos(await promosRes.json());
            if (prodsRes.ok) setProducts(await prodsRes.json());
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const showSuccess = (msg: string) => {
        setSuccessMsg(msg);
        setTimeout(() => setSuccessMsg(''), 3000);
    };

    const handleUploadBanner = async (e: React.ChangeEvent<HTMLInputElement>, type: 'desktop' | 'mobile') => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        const spec = BANNER_SPEC[type];
        const dims = await readImageDimensions(file);
        let warning: string | undefined;
        if (dims && dims.height > 0) {
            const ratio = dims.width / dims.height;
            if (Math.abs(ratio - spec.idealRatio) / spec.idealRatio > 0.35) {
                warning = `Detectado ${dims.width}×${dims.height} px (se sugiere proporción ${type === 'desktop' ? '3:1' : '3:2'} para no recortar).`;
            }
        }

        const setUploading = type === 'desktop' ? setUploadingDesktop : setUploadingMobile;
        const setInfo = type === 'desktop' ? setDesktopInfo : setMobileInfo;
        setUploading(true);
        try {
            const { url } = await uploadMedia(file, 'banners');
            const fieldKey = type === 'desktop' ? 'bannerDesktopUrl' : 'bannerMobileUrl';
            setForm((prev) => ({
                ...prev,
                [fieldKey]: url,
                bannerImageUrl: prev.bannerDesktopUrl || prev.bannerMobileUrl || url,
            }));
            if (dims) {
                setInfo({ width: dims.width, height: dims.height, warning });
            }
            showSuccess(`Banner ${type === 'desktop' ? 'Web PC' : 'Celular'} subido`);
        } catch (err: unknown) {
            alert('Error al subir: ' + (err instanceof Error ? err.message : 'Error desconocido'));
        } finally {
            setUploading(false);
        }
    };

    const clearBannerImage = (type: 'desktop' | 'mobile') => {
        if (type === 'desktop') {
            setDesktopInfo(null);
            setForm((prev) => ({
                ...prev,
                bannerDesktopUrl: '',
                bannerImageUrl: prev.bannerMobileUrl || '',
            }));
        } else {
            setMobileInfo(null);
            setForm((prev) => ({
                ...prev,
                bannerMobileUrl: '',
                bannerImageUrl: prev.bannerDesktopUrl || '',
            }));
        }
    };

    const handleSubmit = async () => {
        if (!form.title.trim()) return alert('Ingresa un título para identificar esta promoción o banner.');
        if (form.hasCoupon) {
            if (!form.code.trim()) return alert('Ingresa el código de descuento (ej: VERANO20) o desactiva la opción de cupón.');
            if (form.discountType !== 'FREE_SHIPPING' && Number(form.discountValue) <= 0) {
                return alert('El valor del descuento debe ser mayor a 0.');
            }
            if (form.discountType === 'ITEM_DISCOUNT' && !form.targetProductId) {
                return alert('Selecciona el producto donde aplica este cupón.');
            }
        } else if (!form.bannerDesktopUrl && !form.bannerMobileUrl) {
            return alert('Sube al menos un banner (PC o Celular) o activa un código de descuento.');
        }

        setSaving(true);
        try {
            const payload = {
                title: form.title.trim(),
                description: form.description.trim() || null,
                code: form.hasCoupon ? form.code.trim().toUpperCase().replace(/\s+/g, '') : (editing?.code?.startsWith('BANNER_') ? editing.code : undefined),
                discountType: form.hasCoupon ? form.discountType : 'PERCENT',
                discountValue: form.hasCoupon ? (form.discountType === 'FREE_SHIPPING' ? 0 : Number(form.discountValue) || 0) : 0,
                isActive: form.isActive,
                startDate: form.startDate || null,
                endDate: form.endDate || null,
                activeDays: form.activeDays.length > 0 ? JSON.stringify(form.activeDays) : null,
                startTime: form.startTime || null,
                endTime: form.endTime || null,
                minOrderAmount: form.hasCoupon ? Number(form.minOrderAmount) || 0 : 0,
                maxUses: form.hasCoupon && Number(form.maxUses) > 0 ? Number(form.maxUses) : null,
                targetProductId: form.hasCoupon && form.discountType === 'ITEM_DISCOUNT' ? form.targetProductId || null : null,
                bannerImageKey: form.bannerImageKey || null,
                bannerImageUrl: form.bannerDesktopUrl || form.bannerMobileUrl || form.bannerImageUrl || null,
                bannerDesktopUrl: form.bannerDesktopUrl || null,
                bannerMobileUrl: form.bannerMobileUrl || null,
            };

            const url = editing ? `${API_URL}/promotions/${editing.id}` : `${API_URL}/promotions`;
            const method = editing ? 'PATCH' : 'POST';

            const res = await authFetch(url, { method, body: JSON.stringify(payload) });
            if (res.ok) {
                showSuccess(editing ? 'Promoción actualizada' : 'Promoción creada');
                setShowForm(false);
                setEditing(null);
                loadData();
            } else {
                const err = await res.json().catch(() => ({}));
                alert(err.message || 'Error al guardar');
            }
        } catch {
            alert('Error de conexión');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('¿Eliminar esta campaña de marketing?')) return;
        await authFetch(`${API_URL}/promotions/${id}`, { method: 'DELETE' });
        showSuccess('Eliminado correctamente');
        loadData();
    };

    const toggleActive = async (promo: Promotion) => {
        await authFetch(`${API_URL}/promotions/${promo.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: !promo.isActive }),
        });
        showSuccess(promo.isActive ? 'Campaña pausada' : 'Campaña activada');
        loadData();
    };

    const openCreate = () => {
        setForm(emptyForm);
        setDesktopInfo(null);
        setMobileInfo(null);
        setEditing(null);
        setShowForm(true);
    };

    const openEdit = (promo: Promotion) => {
        const hasCoupon = promoHasCoupon(promo);
        setForm({
            code: hasCoupon ? promo.code || '' : '',
            title: promo.title || '',
            description: promo.description || '',
            hasCoupon,
            discountType: promo.discountType || 'PERCENT',
            discountValue: Number(promo.discountValue) || 0,
            isActive: promo.isActive,
            startDate: promo.startDate ? promo.startDate.split('T')[0] : '',
            endDate: promo.endDate ? promo.endDate.split('T')[0] : '',
            activeDays: parseDays(promo.activeDays),
            startTime: promo.startTime || '',
            endTime: promo.endTime || '',
            minOrderAmount: Number(promo.minOrderAmount) || 0,
            maxUses: promo.maxUses || 0,
            targetProductId: promo.targetProductId || '',
            bannerImageKey: promo.bannerImageKey || '',
            bannerImageUrl: promo.bannerImageUrl || '',
            bannerDesktopUrl: promo.bannerDesktopUrl || promo.bannerImageUrl || '',
            bannerMobileUrl: promo.bannerMobileUrl || '',
        });
        setDesktopInfo(null);
        setMobileInfo(null);
        setEditing(promo);
        setShowForm(true);
    };

    const toggleDay = (dayId: string) => {
        setForm((p) => ({
            ...p,
            activeDays: p.activeDays.includes(dayId)
                ? p.activeDays.filter((d) => d !== dayId)
                : [...p.activeDays, dayId],
        }));
    };

    if (loading && promos.length === 0) {
        return (
            <div className="flex-1 flex flex-col items-center justify-center min-h-[300px]">
                <Loader2 className="animate-spin text-orange-500 mb-4" size={40} />
                <p className="font-black uppercase text-[10px] tracking-widest text-slate-600 italic">Cargando marketing...</p>
            </div>
        );
    }

    return (
        <div className="space-y-6 animate-in fade-in duration-500 pb-10 min-w-0 overflow-x-hidden">
            {successMsg && (
                <div className="fixed top-6 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:right-6 z-[100] bg-slate-900 border border-slate-800 text-white px-5 py-3.5 rounded-2xl font-black uppercase text-[10px] md:text-xs italic tracking-[0.15em] shadow-2xl flex items-center gap-2.5 max-w-[90vw]">
                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse shrink-0" />
                    <span className="truncate">{successMsg}</span>
                </div>
            )}

            <header className="flex flex-col lg:flex-row justify-between items-stretch lg:items-end gap-4">
                <div className="min-w-0 pl-14 lg:pl-0 text-right lg:text-left">
                    <h1 className="text-3xl md:text-5xl font-black italic tracking-tighter uppercase leading-none text-slate-900">
                        Marketing
                    </h1>
                    <p className="text-slate-600 font-bold uppercase text-[9px] md:text-[10px] tracking-widest mt-1.5">
                        Banners web/celular y códigos de descuento programados
                    </p>
                </div>
                <button
                    type="button"
                    onClick={openCreate}
                    className="w-full lg:w-auto justify-center bg-slate-900 text-white px-6 py-3.5 rounded-2xl font-black uppercase text-[11px] tracking-[0.15em] shadow-lg hover:bg-orange-600 transition-colors flex items-center gap-2.5 italic shrink-0"
                >
                    <PlusCircle size={18} /> Nueva campaña / cupón
                </button>
            </header>

            {showForm && (
                <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <div className="bg-white rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl w-full max-w-4xl max-h-[92dvh] overflow-y-auto overflow-x-hidden flex flex-col">
                        <div className="sticky top-0 bg-white/95 backdrop-blur-md px-5 py-4 sm:p-6 border-b border-slate-100 flex items-center justify-between gap-3 z-20">
                            <div className="min-w-0">
                                <h3 className="text-lg sm:text-2xl font-black italic tracking-tighter uppercase text-slate-900 leading-none truncate">
                                    {editing ? 'Editar campaña' : 'Nueva campaña o cupón'}
                                </h3>
                                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-1">
                                    Banners por dispositivo, horarios y código promocional
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowForm(false)}
                                className="p-2 hover:bg-slate-100 rounded-xl transition-colors shrink-0"
                                aria-label="Cerrar"
                            >
                                <X size={22} className="text-slate-800" />
                            </button>
                        </div>

                        <div className="p-5 sm:p-8 space-y-7">
                            {/* 1. Identidad + Imágenes por dispositivo */}
                            <section className="space-y-4">
                                <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-900 bg-slate-100 px-3 py-1.5 inline-block rounded-lg">
                                    1. Banners e Identidad
                                </h4>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                            Título visible / referencia *
                                        </label>
                                        <input
                                            value={form.title}
                                            placeholder="Ej: 15% Martes de Ceviche"
                                            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                                            className="w-full bg-slate-50 rounded-xl px-4 py-3 font-bold text-sm outline-none focus:border-orange-500 border-2 border-transparent transition-all"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                            Descripción corta (opcional)
                                        </label>
                                        <input
                                            value={form.description}
                                            placeholder="Ej: Válido en retiro y delivery"
                                            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                                            className="w-full bg-slate-50 rounded-xl px-4 py-3 font-bold text-sm outline-none focus:border-orange-500 border-2 border-transparent transition-all"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {(['desktop', 'mobile'] as const).map((device) => {
                                        const spec = BANNER_SPEC[device];
                                        const isDesktop = device === 'desktop';
                                        const url = isDesktop ? form.bannerDesktopUrl : form.bannerMobileUrl;
                                        const isUploading = isDesktop ? uploadingDesktop : uploadingMobile;
                                        const info = isDesktop ? desktopInfo : mobileInfo;
                                        const Icon = isDesktop ? Monitor : Smartphone;

                                        return (
                                            <div key={device} className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-2.5">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div>
                                                        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-900">
                                                            <Icon size={13} className="text-orange-500 shrink-0" />
                                                            {spec.title}
                                                        </p>
                                                        <p className="text-[11px] font-bold text-slate-700 mt-0.5">{spec.dimensions}</p>
                                                        <p className="text-[10px] font-semibold text-slate-500">{spec.formats}</p>
                                                    </div>
                                                    {url && (
                                                        <button
                                                            type="button"
                                                            onClick={() => clearBannerImage(device)}
                                                            className="text-[10px] font-black uppercase text-red-500 hover:text-red-700 px-2 py-1 rounded-lg hover:bg-red-50 shrink-0"
                                                        >
                                                            Quitar
                                                        </button>
                                                    )}
                                                </div>

                                                <div
                                                    className={`relative ${isDesktop ? 'aspect-[3/1]' : 'aspect-[3/2]'} bg-white border-2 border-dashed border-slate-200 rounded-xl overflow-hidden flex flex-col items-center justify-center group`}
                                                >
                                                    {url ? (
                                                        <>
                                                            <img src={url} alt={spec.title} className="w-full h-full object-cover" />
                                                            <div className="absolute bottom-2 right-2 md:inset-0 md:bg-black/40 md:opacity-0 md:group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                                                <label className="bg-white/95 text-slate-900 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase cursor-pointer shadow-md hover:bg-orange-500 hover:text-white transition-colors">
                                                                    <input
                                                                        type="file"
                                                                        className="hidden"
                                                                        accept="image/jpeg,image/png,image/webp"
                                                                        onChange={(e) => handleUploadBanner(e, device)}
                                                                        disabled={isUploading}
                                                                    />
                                                                    {isUploading ? 'Subiendo...' : 'Cambiar foto'}
                                                                </label>
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <label className="w-full h-full flex flex-col items-center justify-center cursor-pointer text-slate-600 hover:text-orange-500 p-3 text-center">
                                                            <input
                                                                type="file"
                                                                className="hidden"
                                                                accept="image/jpeg,image/png,image/webp"
                                                                onChange={(e) => handleUploadBanner(e, device)}
                                                                disabled={isUploading}
                                                            />
                                                            {isUploading ? (
                                                                <Loader2 className="animate-spin mb-1" size={20} />
                                                            ) : (
                                                                <Icon size={22} className="mb-1" />
                                                            )}
                                                            <span className="text-[10px] font-black uppercase tracking-widest">
                                                                {isUploading ? 'Subiendo...' : isDesktop ? 'Subir imagen Web PC' : 'Subir imagen Celular'}
                                                            </span>
                                                        </label>
                                                    )}
                                                </div>

                                                {info && (
                                                    <div className={`text-[10px] font-bold flex items-start gap-1.5 ${info.warning ? 'text-amber-700' : 'text-emerald-700'}`}>
                                                        {info.warning && <AlertTriangle size={12} className="shrink-0 mt-0.5" />}
                                                        <span>
                                                            {info.warning || `Resolución detectada: ${info.width}×${info.height} px`}
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>

                            <hr className="border-slate-100" />

                            {/* 2. Horarios y Fechas */}
                            <section className="space-y-4">
                                <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-900 bg-slate-100 px-3 py-1.5 inline-block rounded-lg">
                                    2. Fechas y Horarios (Hora Chile)
                                </h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="flex items-center gap-1 text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                            <Calendar size={11} /> Fecha inicio (opcional)
                                        </label>
                                        <input
                                            type="date"
                                            value={form.startDate}
                                            onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm outline-none focus:border-orange-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="flex items-center gap-1 text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                            <Calendar size={11} /> Fecha término (opcional)
                                        </label>
                                        <input
                                            type="date"
                                            value={form.endDate}
                                            onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm outline-none focus:border-orange-500"
                                        />
                                    </div>
                                </div>

                                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 space-y-3">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                                        Días y franja horaria
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {DAYS.map((day) => (
                                            <button
                                                key={day.id}
                                                type="button"
                                                onClick={() => toggleDay(day.id)}
                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors ${
                                                    form.activeDays.includes(day.id)
                                                        ? 'bg-orange-500 text-white shadow-sm'
                                                        : 'bg-white border border-slate-200 text-slate-700 hover:border-slate-400'
                                                }`}
                                            >
                                                {day.label}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 pt-1">
                                        <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                                            <span>Desde</span>
                                            <input
                                                type="time"
                                                value={form.startTime}
                                                onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                                                className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 outline-none text-sm font-bold"
                                            />
                                        </label>
                                        <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                                            <span>Hasta</span>
                                            <input
                                                type="time"
                                                value={form.endTime}
                                                onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                                                className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 outline-none text-sm font-bold"
                                            />
                                        </label>
                                    </div>
                                </div>
                            </section>

                            <hr className="border-slate-100" />

                            {/* 3. Código de Descuento */}
                            <section className="space-y-4">
                                <div className="flex items-center justify-between gap-3">
                                    <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-900 bg-slate-100 px-3 py-1.5 rounded-lg">
                                        3. Código de Descuento (Carrito Web)
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={() => setForm((p) => ({ ...p, hasCoupon: !p.hasCoupon }))}
                                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase transition-colors ${
                                            form.hasCoupon ? 'bg-orange-100 text-orange-700' : 'bg-slate-100 text-slate-600'
                                        }`}
                                    >
                                        {form.hasCoupon ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                                        {form.hasCoupon ? 'Con cupón' : 'Solo banner'}
                                    </button>
                                </div>

                                {form.hasCoupon && (
                                    <div className="p-4 sm:p-5 border border-orange-200 bg-orange-50/40 rounded-2xl space-y-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div>
                                                <label className="block text-[9px] font-black uppercase text-orange-600 tracking-widest mb-1.5">
                                                    Código del cupón *
                                                </label>
                                                <input
                                                    value={form.code}
                                                    onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase().replace(/\s+/g, '') }))}
                                                    placeholder="Ej: VERANO20"
                                                    className="w-full bg-white border border-orange-200 rounded-xl px-4 py-3 font-black outline-none focus:border-orange-500 uppercase tracking-widest text-orange-600"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                                    Tipo de descuento
                                                </label>
                                                <select
                                                    value={form.discountType}
                                                    onChange={(e) => setForm((p) => ({ ...p, discountType: e.target.value }))}
                                                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 font-bold text-sm outline-none"
                                                >
                                                    {DISCOUNT_TYPES.map((dt) => (
                                                        <option key={dt.value} value={dt.value}>
                                                            {dt.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            {form.discountType !== 'FREE_SHIPPING' && (
                                                <div>
                                                    <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                                        {form.discountType === 'PERCENT' ? 'Porcentaje (%)' : 'Descuento ($ CLP)'}
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={form.discountType === 'PERCENT' ? 100 : undefined}
                                                        value={form.discountValue}
                                                        onChange={(e) => setForm((p) => ({ ...p, discountValue: Number(e.target.value) }))}
                                                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 font-black text-center outline-none"
                                                    />
                                                </div>
                                            )}
                                            <div>
                                                <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                                    Compra mínima ($)
                                                </label>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    value={form.minOrderAmount}
                                                    onChange={(e) => setForm((p) => ({ ...p, minOrderAmount: Number(e.target.value) }))}
                                                    placeholder="0"
                                                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-center outline-none"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                                    Usos máx. (0 = ilimitado)
                                                </label>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    value={form.maxUses}
                                                    onChange={(e) => setForm((p) => ({ ...p, maxUses: Number(e.target.value) }))}
                                                    placeholder="0"
                                                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-center outline-none"
                                                />
                                            </div>
                                        </div>

                                        {form.discountType === 'ITEM_DISCOUNT' && (
                                            <div>
                                                <label className="block text-[9px] font-black uppercase text-slate-700 tracking-widest mb-1.5">
                                                    Producto específico
                                                </label>
                                                <select
                                                    value={form.targetProductId}
                                                    onChange={(e) => setForm((p) => ({ ...p, targetProductId: e.target.value }))}
                                                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 font-bold text-sm outline-none"
                                                >
                                                    <option value="">Selecciona un producto...</option>
                                                    {products.map((p) => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </section>
                        </div>

                        <div className="sticky bottom-0 bg-white/95 backdrop-blur-md px-5 py-4 sm:p-6 border-t border-slate-100 shrink-0 flex justify-end gap-3 z-20">
                            <button
                                type="button"
                                onClick={() => setShowForm(false)}
                                className="px-5 py-3 rounded-xl border border-slate-200 font-black uppercase text-[10px] text-slate-700 hover:bg-slate-50 transition-colors"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={handleSubmit}
                                disabled={saving || uploadingDesktop || uploadingMobile}
                                className="bg-slate-900 text-white px-7 py-3 rounded-xl font-black uppercase tracking-widest text-xs hover:bg-orange-600 disabled:opacity-50 transition-colors flex items-center gap-2"
                            >
                                {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {promos.length === 0 ? (
                <div className="bg-white border-2 border-dashed border-slate-200 rounded-3xl p-12 sm:p-16 text-center">
                    <Megaphone size={40} className="text-slate-300 mx-auto mb-3" />
                    <p className="text-slate-700 font-black uppercase italic text-sm tracking-widest">Sin campañas activas</p>
                    <p className="text-slate-500 text-xs font-semibold mt-1">
                        Crea un banner programado por horario o un código de descuento para el carrito web.
                    </p>
                </div>
            ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    {promos.map((promo) => {
                        const state = promoScheduleState(promo);
                        const days = parseDays(promo.activeDays);
                        const hasCoupon = promoHasCoupon(promo);
                        const previewUrl = promo.bannerDesktopUrl || promo.bannerMobileUrl || promo.bannerImageUrl;

                        return (
                            <div
                                key={promo.id}
                                className={`bg-white rounded-3xl border shadow-sm overflow-hidden flex flex-col sm:flex-row transition-all ${
                                    state.inactive ? 'opacity-70 border-slate-200' : 'border-slate-100 hover:border-orange-300'
                                }`}
                            >
                                <div className="sm:w-48 min-h-[150px] bg-slate-100 relative border-b sm:border-b-0 sm:border-r border-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                                    {previewUrl ? (
                                        <img src={previewUrl} alt={promo.title} className="w-full h-full object-cover absolute inset-0" />
                                    ) : (
                                        <div className="text-slate-300 flex flex-col items-center gap-1">
                                            {hasCoupon ? <Tag size={28} className="text-orange-400" /> : <ImageIcon size={28} />}
                                            <span className="text-[9px] font-black uppercase text-slate-400">Sin imagen</span>
                                        </div>
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900/75 via-transparent to-transparent flex items-end p-3">
                                        {hasCoupon ? (
                                            <span className="text-white text-[10px] font-black uppercase px-2.5 py-1 bg-black/60 rounded-lg backdrop-blur-sm tracking-wider">
                                                {promo.code}
                                            </span>
                                        ) : (
                                            <span className="text-white text-[9px] font-black uppercase px-2 py-0.5 bg-black/50 rounded-md backdrop-blur-sm">
                                                Solo Banner
                                            </span>
                                        )}
                                    </div>
                                    <div className="absolute top-2.5 right-2.5 flex gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => openEdit(promo)}
                                            className="bg-white/90 backdrop-blur-sm p-1.5 rounded-lg text-slate-800 hover:text-orange-500 shadow-sm"
                                            title="Editar"
                                        >
                                            <Edit size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(promo.id)}
                                            className="bg-white/90 backdrop-blur-sm p-1.5 rounded-lg text-slate-800 hover:text-red-500 shadow-sm"
                                            title="Eliminar"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>

                                <div className="flex-1 p-4 sm:p-5 flex flex-col justify-between gap-3 min-w-0">
                                    <div>
                                        <div className="flex justify-between items-start gap-2">
                                            <h3 className="font-black italic text-base sm:text-lg uppercase tracking-tighter text-slate-900 leading-tight truncate">
                                                {promo.title}
                                            </h3>
                                            <button
                                                type="button"
                                                onClick={() => toggleActive(promo)}
                                                title={promo.isActive ? 'Pausar' : 'Activar'}
                                                className="shrink-0"
                                            >
                                                {promo.isActive ? (
                                                    <ToggleRight size={24} className="text-emerald-500" />
                                                ) : (
                                                    <ToggleLeft size={24} className="text-slate-300" />
                                                )}
                                            </button>
                                        </div>
                                        {promo.description && (
                                            <p className="text-[11px] font-semibold text-slate-500 mt-1 line-clamp-2">{promo.description}</p>
                                        )}

                                        <div className="flex flex-wrap gap-1.5 mt-3">
                                            {hasCoupon && (
                                                <span className="px-2 py-0.5 bg-orange-100 text-orange-700 rounded-md text-[9px] font-black uppercase">
                                                    {promo.discountType === 'FREE_SHIPPING'
                                                        ? 'Envío gratis'
                                                        : promo.discountType === 'PERCENT'
                                                        ? `${Number(promo.discountValue)}% dcto`
                                                        : `$${Number(promo.discountValue).toLocaleString('es-CL')} dcto`}
                                                </span>
                                            )}
                                            {promo.bannerDesktopUrl && (
                                                <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md text-[9px] font-black uppercase">
                                                    PC ✓
                                                </span>
                                            )}
                                            {promo.bannerMobileUrl && (
                                                <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md text-[9px] font-black uppercase">
                                                    Móvil ✓
                                                </span>
                                            )}
                                            {days.length > 0 && (
                                                <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-md text-[9px] font-black uppercase">
                                                    {days.map((d) => DAY_LABEL[d] || d).join(' · ')}
                                                </span>
                                            )}
                                            {(promo.startTime || promo.endTime) && (
                                                <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-md text-[9px] font-black uppercase flex items-center gap-1">
                                                    <Clock size={10} /> {promo.startTime || '00:00'}–{promo.endTime || '23:59'}
                                                </span>
                                            )}
                                            {(promo.startDate || promo.endDate) && (
                                                <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-md text-[9px] font-black uppercase">
                                                    {promo.startDate ? promo.startDate.slice(0, 10) : '...'} →{' '}
                                                    {promo.endDate ? promo.endDate.slice(0, 10) : '...'}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                                        {hasCoupon ? (
                                            <span className="font-bold text-slate-600">
                                                Usos: <strong className="text-slate-900">{promo.currentUses || 0}</strong> /{' '}
                                                {promo.maxUses || '∞'}
                                            </span>
                                        ) : (
                                            <span className="text-[10px] font-bold uppercase text-slate-400">Banner programado</span>
                                        )}
                                        <span className={`text-[10px] font-black uppercase tracking-widest italic ${state.color}`}>
                                            {state.label}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
