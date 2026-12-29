'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { getShippingQuote, getUserAddresses, addUserAddress, createPaymentPreference, API_URL, createSale, getStoreStatus, validatePromotionCode, type StoreStatus, type ValidatedPromotion } from '../../services/api';
import { WEB_DELIVERY_PAUSED_MESSAGE } from '@lomasrico/shared-types';
import { CHECKOUT_CONTACT } from './AuthModal';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useTableSession } from '../../context/TableSessionContext';
import { CheckCircle2, MapPin, Plus, Loader2, ShoppingBag, X, Trash2, ArrowRight, Store, Truck, LogIn, ChevronLeft, ChevronRight as ChevronRightIcon, Instagram, Clock, Tag, Sparkles } from 'lucide-react';
import AddressAutocomplete from '../common/AddressAutocomplete';
import { initMercadoPago, Wallet } from '@mercadopago/sdk-react';
import { cleanModifierLabel, CLOUDINARY_THUMB, cloudinaryTransform, LOCATION, LOYALTY, packChoiceFromModifiers, saleLineTitle } from '@lomasrico/shared-types';
import { quietError } from '../../lib/quietLog';
import { rememberPurchase, trackMeta } from '../../lib/metaPixel';
import { FALLBACK_PRODUCT_IMAGE, resolveProductImage } from '../../lib/productImage';

const INSTAGRAM_URL = 'https://www.instagram.com/cevichelomasrico/';
const INSTAGRAM_HANDLE = '@cevichelomasrico';
const CHILE_TZ = 'America/Santiago';
const SCHEDULE_LEAD_MIN = 70;
const SCHEDULE_MAX_DAYS = 60;

function chileTodayYmd(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: CHILE_TZ }).format(new Date());
}

function addDaysYmd(ymd: string, days: number): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days, 12, 0, 0));
    return dt.toISOString().slice(0, 10);
}

function weekdayOfYmd(ymd: string): number {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0)).getUTCDay();
}

/** Convierte YYYY-MM-DD + HH:MM en hora de Chile (America/Santiago) a ISO UTC respetando cambio de hora. */
function buildChileIso(ymd: string, hhmm: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
    const [y, m, d] = ymd.split('-').map(Number);
    const [hh, mm] = hhmm.split(':').map(Number);
    // Probar con UTC-3 y ajustar por diferencia exacta en America/Santiago
    let guess = Date.UTC(y, m - 1, d, hh + 3, mm, 0);
    for (let i = 0; i < 2; i++) {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: CHILE_TZ,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        }).formatToParts(new Date(guess));
        const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
        const shownUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), 0);
        const wantUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
        const diff = wantUtc - shownUtc;
        if (diff === 0) break;
        guess += diff;
    }
    return new Date(guess).toISOString();
}

function parseHhmmToMin(hhmm: string): number {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
}

function minToHhmm(total: number): string {
    const h = Math.floor(total / 60) % 24;
    const m = total % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function buildScheduleSlotsForDate(
    ymd: string,
    days?: StoreStatus['days'],
): { closedDay: boolean; slots: string[]; opensAt?: string; closesAt?: string } {
    if (!ymd) return { closedDay: false, slots: [] };
    const wd = weekdayOfYmd(ymd);
    const dayCfg = Array.isArray(days) ? days.find((d) => d.day === wd) : undefined;
    if (dayCfg && dayCfg.enabled === false) {
        return { closedDay: true, slots: [] };
    }
    const opensAt = dayCfg?.opensAt || '11:30';
    const closesAt = dayCfg?.closesAt || '22:00';
    const start = parseHhmmToMin(opensAt);
    const end = parseHhmmToMin(closesAt);
    const minTs = Date.now() + SCHEDULE_LEAD_MIN * 60_000;
    const slots: string[] = [];
    for (let m = start; m <= end; m += 30) {
        const hhmm = minToHhmm(m);
        const iso = buildChileIso(ymd, hhmm);
        if (!iso) continue;
        if (new Date(iso).getTime() >= minTs) {
            slots.push(hhmm);
        }
    }
    return { closedDay: false, slots, opensAt, closesAt };
}

function findFirstAvailableSchedule(days?: StoreStatus['days']): { date: string; time: string } {
    const today = chileTodayYmd();
    for (let offset = 0; offset <= 14; offset++) {
        const ymd = addDaysYmd(today, offset);
        const res = buildScheduleSlotsForDate(ymd, days);
        if (!res.closedDay && res.slots.length > 0) {
            return { date: ymd, time: res.slots[0] };
        }
    }
    return { date: today, time: '' };
}

interface Props {
    isOpen: boolean;
    onClose: () => void;
    total: number;
}

const MP_PUBLIC_KEY = process.env.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY || '';
const USES_MERCADO_PAGO = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER !== 'tuu';

if (typeof window !== 'undefined' && USES_MERCADO_PAGO && MP_PUBLIC_KEY) {
    initMercadoPago(MP_PUBLIC_KEY, { locale: 'es-CL' });
}

export default function CheckoutModal({ isOpen, onClose, total }: Props) {
    const { user, isLoggedIn, refreshUser } = useAuth();
    const { items, clearCart, removeFromCart, updateQuantity } = useCart();
    const { session: tableSession } = useTableSession();
    const dineIn = !!tableSession;

    const [address, setAddress] = useState('');
    const [propertyType, setPropertyType] = useState<'HOUSE' | 'APARTMENT'>('HOUSE');
    const [apartment, setApartment] = useState('');
    const [deliveryInstructions, setDeliveryInstructions] = useState('');
    const [scheduleEnabled, setScheduleEnabled] = useState(false);
    const [scheduleDate, setScheduleDate] = useState('');
    const [scheduleTime, setScheduleTime] = useState('');
    const [step, setStep] = useState<1 | 2 | 3>(1);
    const [stepDir, setStepDir] = useState<'forward' | 'back'>('forward');
    const goStep = (next: 1 | 2 | 3) => {
        setStepDir(next >= step ? 'forward' : 'back');
        setStep(next);
    };
    const [savedAddresses, setSavedAddresses] = useState<any[]>([]);
    const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
    const [showNewAddressInput, setShowNewAddressInput] = useState(false);
    const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup'>('delivery');
    const deliveryTypeRef = useRef(deliveryType);
    deliveryTypeRef.current = deliveryType;

    // Coordenadas para envío preciso
    const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | undefined>(undefined);

    const [shippingQuote, setShippingQuote] = useState<any>(null);
    const [shippingHint, setShippingHint] = useState('');
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState<'idle' | 'checking' | 'ready' | 'error' | 'out-of-range' | 'paying' | 'success'>('idle');
    const [errorMsg, setErrorMsg] = useState('');
    const [preferenceId, setPreferenceId] = useState<string | null>(null);
    const [tableBill, setTableBill] = useState<any>(null);
    const [billMode, setBillMode] = useState<'ALL' | 'MINE'>('ALL');
    const [showConfirmPopup, setShowConfirmPopup] = useState(false);
    const [showClosedPopup, setShowClosedPopup] = useState(false);
    const [contact, setContact] = useState({ name: '', phone: '', email: '', marketing: false });
    const [store, setStore] = useState<StoreStatus | null>(null);
    const [promoInput, setPromoInput] = useState('');
    const [appliedPromo, setAppliedPromo] = useState<ValidatedPromotion | null>(null);
    const [promoLoading, setPromoLoading] = useState(false);
    const [promoError, setPromoError] = useState('');
    const [usePoints, setUsePoints] = useState(false);
    const [pointsInput, setPointsInput] = useState('');
    const closed = !dineIn && !!store && (!store.open || !store.ordersEnabled);
    const closedByHours = closed && !!store?.ordersEnabled;
    const closedByOwner = closed && store && !store.ordersEnabled;
    const effectiveClosed = !dineIn && !!store && (!store.ordersEnabled || (!store.open && !scheduleEnabled));
    const scheduleSlotsInfo = buildScheduleSlotsForDate(scheduleDate, store?.days);
    const scheduledIso = scheduleEnabled && scheduleDate && scheduleTime ? buildChileIso(scheduleDate, scheduleTime) : null;

    const enableScheduling = (daysOverride?: StoreStatus['days']) => {
        setScheduleEnabled(true);
        const first = findFirstAvailableSchedule(daysOverride ?? store?.days);
        setScheduleDate((prev) => {
            if (prev) {
                const check = buildScheduleSlotsForDate(prev, daysOverride ?? store?.days);
                if (!check.closedDay && check.slots.length > 0) {
                    setScheduleTime((t) => (check.slots.includes(t) ? t : check.slots[0]));
                    return prev;
                }
            }
            setScheduleTime(first.time);
            return first.date;
        });
    };

    useEffect(() => {
        if (!isOpen || dineIn || items.length === 0) return;
        const shipping = deliveryType === 'delivery' ? Number(shippingQuote?.cost) || 0 : 0;
        trackMeta('InitiateCheckout', {
            currency: 'CLP',
            value: Math.round(total + shipping),
            num_items: items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0),
            content_ids: items.map((item) => item.productId),
            content_type: 'product',
        });
    }, [isOpen]);

    useEffect(() => {
        if (isOpen && !dineIn) {
            if (isLoggedIn) void refreshUser();
            getStoreStatus().then((s) => {
                if (!s) return;
                const isClosed = !s.open || !s.ordersEnabled;
                setStore(s);
                if (s.deliveryEnabled === false) {
                    deliveryTypeRef.current = 'pickup';
                    setDeliveryType('pickup');
                    setShippingQuote(null);
                    setShippingHint('');
                }
                if (!s.open && s.ordersEnabled) {
                    enableScheduling(s.days);
                }
                if (isClosed) setShowClosedPopup(true);
            });
        }
        if (!isOpen) {
            setShowClosedPopup(false);
            setStep(1);
            setErrorMsg('');
            setPreferenceId(null);
            setUsePoints(false);
            setPointsInput('');
        }
    }, [isOpen, dineIn, isLoggedIn, refreshUser]);

    useEffect(() => {
        if (!user) return;
        setContact((c) => ({
            ...c,
            name: c.name || user.name || '',
            phone: c.phone || (user as any).phone || '',
            email: c.email || user.email || '',
        }));
    }, [user]);

    const loadTableBill = async () => {
        if (!tableSession) return null;
        const res = await fetch(`${API_URL}/public/tables/${tableSession.tableNumber}/bill`);
        if (!res.ok) return null;
        const data = await res.json();
        setTableBill(data);
        return data;
    };

    useEffect(() => {
        if (isOpen && dineIn) {
            loadTableBill().catch(() => {});
        }
        if (!isOpen) setShowConfirmPopup(false);
    }, [isOpen, dineIn, tableSession?.tableNumber]);

    const sendToTableAccount = async () => {
        if (!tableSession || items.length === 0) return;
        setLoading(true);
        setErrorMsg('');
        try {
            const res = await fetch(`${API_URL}/public/tables/guests/${tableSession.id}/items`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    claimToken: tableSession.claimToken,
                    items: items.map((item) => ({
                        sellingProductId: item.productId,
                        quantity: item.quantity,
                        modifiers: item.modifiers,
                    })),
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'No se pudo agregar a tu cuenta');
            const kitchen = await fetch(`${API_URL}/public/tables/guests/${tableSession.id}/send-kitchen`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ claimToken: tableSession.claimToken }),
            });
            if (!kitchen.ok) {
                const kitchenData = await kitchen.json().catch(() => ({}));
                throw new Error(kitchenData.message || 'Se agregó, pero no se envió a cocina');
            }
            clearCart();
            await loadTableBill();
            setStatus('success');
            setShowConfirmPopup(false);
        } catch (e: any) {
            setErrorMsg(e.message || 'No se pudo enviar a tu cuenta');
        } finally {
            setLoading(false);
        }
    };

    const requestTableBill = async (mode: 'ALL' | 'GUEST') => {
        if (!tableSession) return;
        setLoading(true);
        try {
            const res = await fetch(`${API_URL}/public/tables/${tableSession.tableNumber}/request-bill`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    mode,
                    guestId: tableSession.id,
                    guestName: tableSession.name,
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'No se pudo pedir la cuenta');
            setTableBill(data);
            alert(mode === 'ALL' ? 'Se pidió una sola cuenta. El garzón ya puede cobrar.' : 'Se pidió tu cuenta. El garzón ya puede cobrar.');
        } catch (e: any) {
            setErrorMsg(e.message);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
    }, [isOpen, dineIn]);

    useEffect(() => {
        if (isOpen && isLoggedIn && user) {
            loadAddresses();
        }
    }, [isOpen, isLoggedIn, user]);

    const loadAddresses = async () => {
        if (!user) return;
        try {
            const addresses = await getUserAddresses(user.id);
            setSavedAddresses(addresses);
            if (addresses.length > 0) {
                const defaultAddr = addresses.find((a: any) => a.isDefault) || addresses[0];
                handleSelectSavedAddress(defaultAddr);
            } else {
                setShowNewAddressInput(true);
            }
        } catch (e) {
            quietError('Failed to load addresses');
            setShowNewAddressInput(true);
        }
    };

    const handleSelectSavedAddress = async (addr: any) => {
        setSelectedAddressId(addr.id);
        setAddress(addr.addressText);
        setCoordinates(addr.lat && addr.lng ? { lat: addr.lat, lng: addr.lng } : undefined);
        setShowNewAddressInput(false);
        if (deliveryTypeRef.current !== 'delivery') return;
        calculateShipping(addr.addressText, addr.lat && addr.lng ? { lat: addr.lat, lng: addr.lng } : undefined);
    };

    const calculateShipping = async (addrText: string, coords?: { lat: number; lng: number }) => {
        if (!addrText) return;
        if (deliveryTypeRef.current !== 'delivery') return;
        setLoading(true);
        setStatus('checking');
        setErrorMsg('');
        setShippingQuote(null);
        setShippingHint('');

        try {
            const quote = await getShippingQuote(addrText, coords, total);
            if (deliveryTypeRef.current !== 'delivery') return;
            if (!quote.valid) {
                setStatus('out-of-range');
                setShippingQuote(null);
                setShippingHint(quote.reason || 'Elige la dirección desde las sugerencias (con calle y número).');
            } else {
                setShippingQuote(quote);
                setShippingHint(quote.reason || '');
                setStatus('ready');
            }
        } catch (e) {
            if (deliveryTypeRef.current !== 'delivery') return;
            setStatus('error');
            setShippingQuote(null);
            setShippingHint('Servicio de despacho no disponible.');
        } finally {
            setLoading(false);
        }
    };

    const handleAddressSelect = (data: { address: string; lat?: number; lng?: number }) => {
        setAddress(data.address);
        if (data.lat && data.lng) {
            setCoordinates({ lat: data.lat, lng: data.lng });
            calculateShipping(data.address, { lat: data.lat, lng: data.lng });
        } else {
            setCoordinates(undefined);
            calculateShipping(data.address);
        }
    };

    const handleAddNewAddress = async () => {
        if (!address || !user) return;
        setLoading(true);
        try {
            const newAddr = await addUserAddress(user.id, {
                addressText: address,
                isDefault: savedAddresses.length === 0,
                latitude: coordinates?.lat,
                longitude: coordinates?.lng
            });
            setSavedAddresses([newAddr, ...savedAddresses]);
            setSelectedAddressId(newAddr.id);
            setShowNewAddressInput(false);
            // Ya calculamos shipping al seleccionar, no es necesario recalcular si no cambió
        } catch (e) {
            setErrorMsg('Error al guardar dirección.');
        } finally {
            setLoading(false);
        }
    };

    const baseShipping = deliveryType === 'delivery' ? (Number(shippingQuote?.cost) || 0) : 0;
    const effectiveShipping = appliedPromo?.freeShipping ? 0 : baseShipping;
    const promoDiscount = appliedPromo?.discountAmount || 0;

    // Club Puntos: 1 pt = $1 CLP, mín. 1.000 pts, máx. 50% del subtotal de productos, no acumulable con cupón
    const availablePoints = isLoggedIn ? Math.max(0, Math.floor(Number((user as any)?.loyaltyPoints) || 0)) : 0;
    const maxPointsByOrder = Math.floor(total * LOYALTY.maxRedemptionPercent);
    const maxRedeemablePoints = Math.min(availablePoints, maxPointsByOrder);
    const canRedeemPoints = isLoggedIn && !appliedPromo && availablePoints >= LOYALTY.minRedemption && maxRedeemablePoints >= LOYALTY.minRedemption;
    const parsedPointsInput = Math.floor(Number(String(pointsInput).replace(/\D/g, '')) || 0);
    const pointsError = usePoints && canRedeemPoints
        ? parsedPointsInput < LOYALTY.minRedemption
            ? `Mínimo ${LOYALTY.minRedemption.toLocaleString('es-CL')} pts para canjear`
            : parsedPointsInput > maxRedeemablePoints
                ? `Puedes canjear hasta ${maxRedeemablePoints.toLocaleString('es-CL')} pts en este pedido (máx. 50%)`
                : ''
        : '';
    const appliedPoints = usePoints && canRedeemPoints && !pointsError ? parsedPointsInput : 0;
    const netProductsTotal = Math.max(0, total - promoDiscount - appliedPoints);
    const finalTotal = netProductsTotal + effectiveShipping;
    const pointsToEarnPreview = isLoggedIn ? Math.floor(netProductsTotal * LOYALTY.pointsPerCLP) : 0;
    const canPay = ((deliveryType === 'pickup') || (status === 'ready')) && !pointsError;

    const toggleUsePoints = () => {
        if (!canRedeemPoints) return;
        if (usePoints) {
            setUsePoints(false);
            setPointsInput('');
            setPreferenceId(null);
        } else {
            setUsePoints(true);
            setPointsInput(String(maxRedeemablePoints));
            setPreferenceId(null);
            setErrorMsg('');
        }
    };

    useEffect(() => {
        if (!usePoints) return;
        if (!canRedeemPoints) {
            setUsePoints(false);
            setPointsInput('');
            return;
        }
        if (parsedPointsInput > maxRedeemablePoints) {
            setPointsInput(String(maxRedeemablePoints));
        }
    }, [usePoints, canRedeemPoints, maxRedeemablePoints, parsedPointsInput]);

    const handleApplyPromo = async () => {
        const code = promoInput.trim().toUpperCase();
        if (!code || items.length === 0) return;
        setPromoLoading(true);
        setPromoError('');
        try {
            const validated = await validatePromotionCode({
                code,
                subtotal: total,
                fulfillmentType: deliveryType === 'delivery' ? 'DELIVERY' : 'TAKEAWAY',
                lines: items.map((i) => ({
                    sellingProductId: i.productId,
                    quantity: i.quantity,
                    unitPrice: i.price,
                })),
            });
            setAppliedPromo(validated);
            setPromoInput(validated.code);
            setUsePoints(false);
            setPointsInput('');
            setPreferenceId(null);
        } catch (e: any) {
            setAppliedPromo(null);
            setPromoError(e?.message || 'Código no válido');
        } finally {
            setPromoLoading(false);
        }
    };

    const clearAppliedPromo = () => {
        setAppliedPromo(null);
        setPromoInput('');
        setPromoError('');
        setPreferenceId(null);
    };

    useEffect(() => {
        if (items.length === 0) {
            if (appliedPromo || promoError) {
                setAppliedPromo(null);
                setPromoError('');
            }
            return;
        }
        if (!isOpen || dineIn || !appliedPromo?.code) return;
        let active = true;
        validatePromotionCode({
            code: appliedPromo.code,
            subtotal: total,
            fulfillmentType: deliveryType === 'delivery' ? 'DELIVERY' : 'TAKEAWAY',
            lines: items.map((i) => ({
                sellingProductId: i.productId,
                quantity: i.quantity,
                unitPrice: i.price,
            })),
        })
            .then((validated) => {
                if (active) setAppliedPromo(validated);
            })
            .catch((e: any) => {
                if (active) {
                    setAppliedPromo(null);
                    setPromoError(e?.message || 'El cupón dejó de aplicar al pedido actual');
                }
            });
        return () => {
            active = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [total, deliveryType, items.length, isOpen, dineIn]);

    const handleDeliveryTypeChange = (type: 'delivery' | 'pickup') => {
        if (type === 'delivery' && store?.deliveryEnabled === false) return;
        setDeliveryType(type);
        deliveryTypeRef.current = type;
        if (type === 'pickup') {
            setShippingQuote(null);
            setShippingHint('');
            setErrorMsg('');
            setStatus('ready');
        } else if (address) {
            calculateShipping(address, coordinates);
        } else {
            setStatus('idle');
        }
    };

    // Recalcular despacho si cambia el subtotal (umbrales de gratis)
    useEffect(() => {
        if (!isOpen || deliveryType !== 'delivery' || !address) return;
        void calculateShipping(address, coordinates);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [total, isOpen]);

    const validateDeliveryStep = (): string | null => {
        if (closedByOwner) return 'Por ahora los pedidos web están pausados.';
        if (closedByHours && !scheduleEnabled) return 'Estamos fuera de horario. Activa "Programar pedido" para elegir fecha y hora.';
        if (deliveryType === 'delivery' && !address) return 'Ingresa una dirección válida desde las sugerencias.';
        if (deliveryType === 'delivery' && status !== 'ready') return shippingHint || 'Confirma tu dirección de despacho para continuar.';
        if (deliveryType === 'delivery' && propertyType === 'APARTMENT' && !apartment.trim()) return 'Ingresa el número de departamento.';
        if (scheduleEnabled && (!scheduledIso || !scheduleSlotsInfo.slots.includes(scheduleTime))) return 'Elige una fecha y hora válida para programar tu pedido.';
        return null;
    };

    const goNextFromDelivery = () => {
        if (closedByOwner) {
            setShowClosedPopup(true);
            return;
        }
        if (closedByHours && !scheduleEnabled) {
            enableScheduling();
            setErrorMsg('');
            return;
        }
        const err = validateDeliveryStep();
        if (err) {
            setErrorMsg(err);
            return;
        }
        setErrorMsg('');
        goStep(3);
    };

    // Create preference and show Wallet Brick
    const handlePreparePayment = async () => {
        if (effectiveClosed) {
            setShowClosedPopup(true);
            return;
        }
        if (deliveryType === 'delivery' && !address) {
            setErrorMsg('Ingresa una dirección válida');
            return;
        }
        if (deliveryType === 'delivery' && propertyType === 'APARTMENT' && !apartment.trim()) {
            setErrorMsg('Ingresa el número de departamento');
            return;
        }
        if (scheduleEnabled && (!scheduledIso || !scheduleSlotsInfo.slots.includes(scheduleTime))) {
            setErrorMsg('Elige una fecha y hora válida para programar tu pedido');
            return;
        }
        if (contact.name.trim().length < 2 || contact.phone.replace(/\D/g, '').length < 8 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact.email.trim())) {
            setErrorMsg('Completa tu nombre, teléfono y correo');
            return;
        }
        if (usePoints && pointsError) {
            setErrorMsg(pointsError);
            return;
        }

        setLoading(true);
        setStatus('paying');
        setErrorMsg('');
        let redirecting = false;
        setPreferenceId(null);

        try {
            if (!isLoggedIn) {
                localStorage.setItem(CHECKOUT_CONTACT, JSON.stringify({ name: contact.name, phone: contact.phone, email: contact.email }));
            }
            // Create sale first
            const sale = await createSale(items, {
                contact,
                promotionCode: appliedPromo?.code,
                pointsToRedeem: appliedPoints > 0 ? appliedPoints : undefined,
                scheduledFor: scheduledIso || undefined,
                shippingData: deliveryType === 'delivery' ? {
                    address: address,
                    coordinates: coordinates,
                    propertyType,
                    ...(propertyType === 'APARTMENT' ? { apartment: apartment.trim() } : {}),
                    ...(deliveryInstructions.trim() ? { deliveryInstructions: deliveryInstructions.trim() } : {}),
                } : undefined
            });

            const prefRes = await fetch(`${API_URL}/payments/create-preference`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId: sale.id })
            });

            if (!prefRes.ok) {
                const errData = await prefRes.json().catch(() => ({}));
                throw new Error(errData.message || `Error ${prefRes.status} iniciando el pago`);
            }

            const pref = await prefRes.json();
            const preferenceId = pref.preferenceId || pref.id;
            const initPoint = typeof pref.initPoint === 'string' ? pref.initPoint : '';
            try { sessionStorage.setItem('lr_pending_web_order', sale.id); } catch { /* navegador privado */ }
            rememberPurchase({
                orderId: sale.id,
                value: Math.round(finalTotal),
                contents: items.map((item) => ({
                    id: item.productId,
                    quantity: Math.max(1, Number(item.quantity) || 1),
                    item_price: Number(item.price) || 0,
                })),
            });
            if (USES_MERCADO_PAGO && MP_PUBLIC_KEY && preferenceId) {
                setPreferenceId(preferenceId);
            } else if (initPoint) {
                redirecting = true;
                window.location.assign(initPoint);
            } else {
                throw new Error('No se pudo iniciar el pago.');
            }

        } catch (e: any) {
            const msg = e?.message || 'Error desconocido al iniciar el pago';
            quietError('[Checkout] Payment failed:', msg, e);
            setStatus('error');
            setErrorMsg(msg);
            setPreferenceId(null);
        } finally {
            if (!redirecting) setLoading(false);
        }
    };

    if (!isOpen) return null;

    const mine = tableBill?.guests?.find((g: any) => g.id === tableSession?.id);
    const isFirstPlate = dineIn && !(mine?.items?.length);
    const aptChip = apartment.trim()
        ? (/^(depto|dpto|dept|of\.?|oficina|piso|torre)\b/i.test(apartment.trim()) ? apartment.trim() : `Depto ${apartment.trim()}`)
        : '';

    return (
        <>
        <div className="fixed inset-0 bg-black/75 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm overflow-hidden ui-backdrop">
            <div className="bg-[#f8f9fa] rounded-t-[2rem] sm:rounded-[2rem] w-full max-w-5xl h-[92dvh] sm:h-[85vh] flex flex-col md:flex-row shadow-2xl overflow-hidden relative ui-sheet">
                {/* Close Button */}
                <button
                    type="button"
                    onClick={onClose}
                    className="absolute top-3.5 right-3.5 z-50 bg-white/80 hover:bg-white p-2 rounded-full backdrop-blur-sm transition-all shadow-sm border border-slate-100"
                    aria-label="Cerrar"
                >
                    <X size={18} className="text-slate-900" />
                </button>

                {/* MOBILE STEP BAR (solo en web, oculto en mesa QR y en desktop) */}
                {!dineIn && (
                    <div className="md:hidden shrink-0 bg-white border-b border-slate-100 px-5 pt-4 pb-3 space-y-3">
                        <h2 className="text-2xl font-[900] italic tracking-tighter uppercase text-slate-900 flex items-center gap-2.5 pr-10">
                            <ShoppingBag className="text-[#f2642e]" strokeWidth={2.5} size={22} />
                            Tu Pedido
                        </h2>
                        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
                            {([
                                { n: 1 as const, label: '1. Pedido' },
                                { n: 2 as const, label: '2. Entrega' },
                                { n: 3 as const, label: '3. Pago' },
                            ]).map((s) => {
                                const active = step === s.n;
                                const canJump = s.n === 1 || (s.n === 2 && items.length > 0) || (s.n === 3 && items.length > 0 && !validateDeliveryStep());
                                return (
                                    <button
                                        key={s.n}
                                        type="button"
                                        disabled={!canJump}
                                        onClick={() => { setErrorMsg(''); goStep(s.n); }}
                                        className={`py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all active:scale-[0.97] ${active
                                            ? 'bg-slate-900 text-white shadow-sm'
                                            : canJump
                                                ? 'text-slate-800 hover:bg-white/60'
                                                : 'text-slate-400 cursor-not-allowed'}`}
                                    >
                                        {s.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* LEFT COLUMN: Order Details (Desktop siempre visible · Móvil solo en Paso 1 o en dineIn) */}
                <div className={`${!dineIn && step !== 1 ? 'hidden md:flex' : 'flex'} flex-1 min-h-0 flex-col overflow-hidden bg-white md:border-r border-slate-100`}>
                    <div className={`${dineIn ? 'block' : 'hidden md:block'} p-6 md:p-8 pb-2 md:pb-4 shrink-0`}>
                        <h2 className="text-3xl font-[900] italic tracking-tighter uppercase text-slate-900 flex items-center gap-3">
                            <ShoppingBag className="text-[#f2642e]" strokeWidth={2.5} size={28} />
                            {dineIn ? `Mesa ${tableSession?.tableNumber}` : 'Tu Pedido'}
                        </h2>
                        {dineIn && (
                            <p className="text-[10px] font-black uppercase tracking-widest text-orange-500 mt-2">
                                Pedido de {tableSession?.name}
                            </p>
                        )}
                    </div>

                    {/* Cart Items List */}
                    <div
                        key={!dineIn && step === 1 ? `step1-${stepDir}` : 'cart-desktop'}
                        className={`flex-1 min-h-0 overflow-y-auto px-5 md:px-8 py-3 space-y-3 ${!dineIn && step === 1 ? (stepDir === 'back' ? 'ui-step-back' : 'ui-step-forward') : ''}`}
                    >
                        {items.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center text-slate-900 gap-3 py-10">
                                <ShoppingBag size={44} className="text-slate-300" />
                                <p className="font-black uppercase tracking-widest text-xs text-slate-600">Carrito Vacío</p>
                            </div>
                        ) : (
                            items.map((item) => (
                                <div key={item.tempId} className="flex gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-100 items-start group hover:border-slate-200 transition-colors">
                                    <div className="w-16 h-16 rounded-xl bg-white flex items-center justify-center shadow-sm overflow-hidden shrink-0 relative">
                                        {(() => {
                                            const imgInfo = resolveProductImage(item.imageUrl);
                                            const thumbSrc = imgInfo.isFallback ? imgInfo.src : cloudinaryTransform(imgInfo.src, CLOUDINARY_THUMB);
                                            return (
                                                <img
                                                    src={thumbSrc}
                                                    onError={(e) => {
                                                        const target = e.currentTarget;
                                                        if (!target.src.includes('Logo')) {
                                                            target.src = FALLBACK_PRODUCT_IMAGE;
                                                            target.className = 'w-full h-full object-contain p-2 opacity-20';
                                                        }
                                                    }}
                                                    className={imgInfo.isFallback ? 'w-full h-full object-contain p-2 opacity-25' : 'w-full h-full object-cover'}
                                                    alt={item.name}
                                                />
                                            );
                                        })()}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex justify-between items-start">
                                            <h4 className="font-black text-sm uppercase text-slate-900 leading-tight">
                                                {packChoiceFromModifiers(item.modifiers) ? saleLineTitle(item.name, item.quantity, item.modifiers) : item.name}
                                            </h4>
                                            <span className="font-black text-sm text-[#f2642e] ml-2">${(item.price * item.quantity).toLocaleString('es-CL')}</span>
                                        </div>
                                        {/* Legacy: protein names */}
                                        {item.modifiers?.selectedProteins?.length > 0 && (
                                            <p className="text-[10px] text-slate-900 font-bold mt-1 line-clamp-1">
                                                {(item.modifiers.selectedProteinNames || item.modifiers.selectedProteins).join(', ')}
                                            </p>
                                        )}
                                        {/* Dynamic: modifier selections */}
                                        {(item.modifiers?.dynamicSelections?.length ?? 0) > 0 && (
                                            <div className="flex flex-wrap gap-1 mt-1">
                                                {item.modifiers?.dynamicSelections
                                                    ?.filter((ds: any) => !ds.priceIsFinal && ds.selectedOptions?.length > 0)
                                                    .map((ds: any) => {
                                                        const counts = new Map<string, number>();
                                                        for (const o of ds.selectedOptions || []) {
                                                            const key = o.name || o.id;
                                                            counts.set(key, (counts.get(key) || 0) + 1);
                                                        }
                                                        const label = [...counts.entries()]
                                                            .map(([name, qty]) => (qty > 1 ? `${name} ×${qty}` : name))
                                                            .join(', ');
                                                        return (
                                                        <span key={ds.groupId} className="text-[9px] bg-slate-100 text-slate-900 font-bold px-2 py-0.5 rounded-full">
                                                            {label}
                                                        </span>
                                                        );
                                                    })}
                                            </div>
                                        )}
                                        {item.modifiers?.extras?.map((ex: any) => (
                                            <p key={ex.id} className="text-[10px] text-green-600 font-bold mt-1 leading-tight">
                                                + {ex.name}
                                            </p>
                                        ))}
                                        <div className="flex justify-between items-center mt-3">
                                            <div className="flex items-center gap-2">
                                                <button
                                                    onClick={() => {
                                                        if (item.quantity <= 1) {
                                                            removeFromCart(item.tempId);
                                                        } else {
                                                            updateQuantity(item.tempId, item.quantity - 1);
                                                        }
                                                    }}
                                                    className="w-7 h-7 rounded-lg border border-slate-200 flex items-center justify-center text-slate-900 hover:border-red-300 hover:text-red-500 transition-all active:scale-90"
                                                >
                                                    {item.quantity <= 1 ? <Trash2 size={12} /> : <span className="text-sm font-black leading-none">−</span>}
                                                </button>
                                                <span className="w-6 text-center text-sm font-black text-slate-900 tabular-nums">{item.quantity}</span>
                                                <button
                                                    onClick={() => {
                                                        const max = item.maxQuantity ?? 999;
                                                        if (item.quantity < max) {
                                                            updateQuantity(item.tempId, item.quantity + 1);
                                                        }
                                                    }}
                                                    disabled={item.maxQuantity != null && item.quantity >= item.maxQuantity}
                                                    className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-all active:scale-90 ${
                                                        item.maxQuantity != null && item.quantity >= item.maxQuantity
                                                            ? 'border-red-200 text-red-300 cursor-not-allowed bg-red-50'
                                                            : 'border-slate-200 text-slate-900 hover:border-orange-300 hover:text-orange-500'
                                                    }`}
                                                >
                                                    <span className="text-sm font-black leading-none">+</span>
                                                </button>
                                                {item.maxQuantity != null && item.maxQuantity < 999 && (
                                                    <span className={`text-[8px] font-black uppercase tracking-wider ml-1 ${
                                                        item.quantity >= item.maxQuantity ? 'text-red-400' : 'text-slate-900'
                                                    }`}>
                                                        máx {item.maxQuantity}
                                                    </span>
                                                )}
                                            </div>
                                            <button
                                                onClick={() => removeFromCart(item.tempId)}
                                                className="text-slate-900 hover:text-red-500 transition-colors"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                    {/* Mobile Step 1 Footer */}
                    {!dineIn && (
                        <div className="md:hidden shrink-0 border-t border-slate-200 bg-white px-5 py-3.5 flex items-center justify-between gap-3">
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">Subtotal</p>
                                <p className="text-2xl font-[900] text-[#f2642e] leading-none">${total.toLocaleString('es-CL')}</p>
                            </div>
                            <button
                                type="button"
                                disabled={items.length === 0}
                                onClick={() => {
                                    if (closedByOwner) { setShowClosedPopup(true); return; }
                                    setErrorMsg('');
                                    goStep(2);
                                }}
                                className={`px-6 py-3.5 rounded-2xl font-black text-xs uppercase tracking-widest flex items-center gap-2 transition-all active:scale-[0.98] ${items.length > 0
                                    ? 'bg-slate-900 text-white hover:bg-[#f2642e] shadow-lg'
                                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'}`}
                            >
                                <span className="italic">Continuar</span>
                                <ArrowRight size={15} strokeWidth={3} />
                            </button>
                        </div>
                    )}
                </div>

                {/* RIGHT COLUMN: Actions & Summary (Desktop 2 pasos Entrega -> Pago · Móvil Pasos 2 y 3) */}
                <div className={`${!dineIn && step === 1 ? 'hidden md:flex' : 'flex'} w-full md:w-[420px] bg-slate-100 flex-1 md:flex-none min-h-0 flex-col relative overflow-hidden`}>

                    {dineIn ? (
                        <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-4">
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-900">Estás en la mesa</p>
                            <div className="bg-white p-4 rounded-2xl border border-orange-100">
                                <p className="text-xs font-black uppercase text-orange-500">Mesa {tableSession?.tableNumber}</p>
                                <p className="text-lg font-black italic uppercase">{tableSession?.name}</p>
                                <p className="text-xs font-bold text-slate-900 mt-1">
                                    Cuando lo tengas listo, envíalo a cocina. Te vamos a pedir que lo confirmes.
                                </p>
                            </div>
                            {tableBill && (
                                <div className="space-y-2">
                                    <div className="grid grid-cols-2 gap-2">
                                        <button type="button" onClick={() => setBillMode('ALL')} className={`py-3 rounded-2xl font-black uppercase italic text-xs ${billMode === 'ALL' ? 'bg-slate-900 text-white' : 'bg-white'}`}>
                                            Una cuenta
                                        </button>
                                        <button type="button" onClick={() => setBillMode('MINE')} className={`py-3 rounded-2xl font-black uppercase italic text-xs ${billMode === 'MINE' ? 'bg-slate-900 text-white' : 'bg-white'}`}>
                                            Mi cuenta
                                        </button>
                                    </div>
                                    {(billMode === 'ALL' ? tableBill.guests : tableBill.guests.filter((g: any) => g.id === tableSession?.id)).map((g: any) => (
                                        <div key={g.id} className="bg-white rounded-2xl p-3">
                                            <div className="flex justify-between font-black italic uppercase text-xs">
                                                <span>{g.name}</span>
                                                <span>${Number(g.total).toLocaleString('es-CL')}</span>
                                            </div>
                                            {g.items?.map((item: any) => (
                                                <p key={item.id} className="text-[10px] font-bold text-slate-900">{saleLineTitle(item.name, item.quantity, item.modifiers)}</p>
                                            ))}
                                        </div>
                                    ))}
                                    {billMode === 'ALL' && (
                                        <p className="text-xl font-black italic">Total ${Number(tableBill.grandTotal || 0).toLocaleString('es-CL')}</p>
                                    )}
                                </div>
                            )}
                            {errorMsg && (
                                <div className="bg-red-50 border-2 border-red-200 p-4 rounded-2xl text-xs font-bold text-red-600">{errorMsg}</div>
                            )}
                            <button
                                type="button"
                                onClick={() => {
                                    setShowConfirmPopup(true);
                                }}
                                disabled={items.length === 0}
                                className={`w-full py-5 rounded-2xl font-black text-base uppercase tracking-widest shadow-2xl ${
                                    items.length > 0 ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                }`}
                            >
                                <span className="italic">Enviar a cocina</span>
                            </button>
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => requestTableBill(billMode === 'ALL' ? 'ALL' : 'GUEST')}
                                className="w-full py-4 rounded-2xl bg-orange-500 text-white font-black uppercase italic text-sm"
                            >
                                {billMode === 'ALL' ? 'Pedir una sola cuenta' : 'Pedir mi cuenta'}
                            </button>
                        </div>
                    ) : (
                    <>
                    {/* Desktop 2-step switcher (Entrega / Pago) */}
                    <div className="hidden md:grid grid-cols-2 gap-1.5 bg-white border-b border-slate-200/80 px-6 py-4 pr-14 shrink-0">
                        <button
                            type="button"
                            onClick={() => { setErrorMsg(''); goStep(2); }}
                            className={`py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all active:scale-[0.98] ${step !== 3
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                        >
                            1. Entrega
                        </button>
                        <button
                            type="button"
                            onClick={() => goNextFromDelivery()}
                            className={`py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all active:scale-[0.98] ${step === 3
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                        >
                            2. Datos y Pago
                        </button>
                    </div>

                    {/* Step Content Area */}
                    <div className="flex-1 min-h-0 overflow-y-auto p-5 md:p-6">
                    <div
                        key={`right-step-${step === 3 ? 3 : 2}`}
                        className={`space-y-4 ${stepDir === 'back' ? 'ui-step-back' : 'ui-step-forward'}`}
                    >
                    {step !== 3 ? (
                    <>
                    {/* Delivery Type Selector */}
                    <div className="space-y-2.5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-900">¿Cómo lo recibes?</p>
                        {store?.deliveryEnabled === false && (
                            <div className="bg-amber-50 border border-amber-100 rounded-2xl p-3">
                                <p className="text-xs font-bold text-slate-900 leading-snug">{WEB_DELIVERY_PAUSED_MESSAGE}</p>
                            </div>
                        )}
                        <div className={`grid gap-2 ${store?.deliveryEnabled === false ? 'grid-cols-1' : 'grid-cols-2'}`}>
                            {store?.deliveryEnabled !== false && (
                            <button
                                type="button"
                                onClick={() => handleDeliveryTypeChange('delivery')}
                                className={`p-3 rounded-2xl border-2 flex items-center justify-center gap-2 transition-all ${deliveryType === 'delivery'
                                    ? 'border-slate-900 bg-white shadow-sm'
                                    : 'border-slate-200 bg-white/50 opacity-60 hover:opacity-100'
                                    }`}
                            >
                                <Truck size={16} className={deliveryType === 'delivery' ? 'text-[#f2642e]' : 'text-slate-900'} />
                                <span className="font-black text-xs uppercase text-slate-800">Delivery</span>
                            </button>
                            )}
                            <button
                                type="button"
                                onClick={() => handleDeliveryTypeChange('pickup')}
                                className={`p-3 rounded-2xl border-2 flex items-center justify-center gap-2 transition-all ${deliveryType === 'pickup'
                                    ? 'border-slate-900 bg-white shadow-sm'
                                    : 'border-slate-200 bg-white/50 opacity-60 hover:opacity-100'
                                    }`}
                            >
                                <Store size={16} className={deliveryType === 'pickup' ? 'text-[#f2642e]' : 'text-slate-900'} />
                                <span className="font-black text-xs uppercase text-slate-800">Retiro</span>
                            </button>
                        </div>
                    </div>

                    {/* Shipping Section — solo visible en Delivery */}
                    {deliveryType === 'delivery' && <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-slate-900">
                            <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest">
                                <MapPin size={14} /> Dirección
                            </span>
                            {!isLoggedIn && (
                                <button
                                    type="button"
                                    onClick={() => (window as any).openAuthModal?.()}
                                    className="text-[10px] font-black uppercase tracking-wider text-[#f2642e] hover:underline flex items-center gap-1"
                                >
                                    <LogIn size={12} /> Ingresar
                                </button>
                            )}
                        </div>

                        {/* Input Area */}
                        {!isLoggedIn ? (
                            <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
                                <AddressAutocomplete
                                    onSelect={handleAddressSelect}
                                    placeholder="Ingresa calle y número..."
                                    defaultValue={address}
                                />
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {savedAddresses.length > 0 && !showNewAddressInput && (
                                    <div className="space-y-2 ui-step-forward">
                                        {savedAddresses.map(addr => (
                                            <div
                                                key={addr.id}
                                                onClick={() => handleSelectSavedAddress(addr)}
                                                className={`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center gap-3 group relative overflow-hidden ${selectedAddressId === addr.id
                                                    ? 'bg-white border-[#f2642e] shadow-lg shadow-orange-100/50 scale-[1.02]'
                                                    : 'bg-white border-slate-100 opacity-70 hover:opacity-100 hover:border-slate-300'
                                                    }`}
                                            >
                                                {selectedAddressId === addr.id && (
                                                    <div className="absolute top-0 right-0 p-1">
                                                        <div className="w-8 h-8 bg-[#f2642e] rotate-45 translate-x-4 -translate-y-4 flex items-center justify-center pt-3 pr-3">
                                                            <CheckCircle2 size={10} className="text-white -rotate-45" />
                                                        </div>
                                                    </div>
                                                )}
                                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${selectedAddressId === addr.id ? 'bg-orange-50 text-[#f2642e]' : 'bg-slate-50 text-slate-900'}`}>
                                                    <MapPin size={18} />
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <span className="font-black text-[11px] uppercase text-slate-900 truncate block tracking-tight">{addr.addressText}</span>
                                                    {addr.isDefault ? (
                                                        <span className="text-[8px] font-black uppercase text-[#f2642e] tracking-widest mt-0.5 block italic">Dirección Principal</span>
                                                    ) : (
                                                        <span className="text-[8px] font-bold uppercase text-slate-900 tracking-widest mt-0.5 block italic">Dirección Guardada</span>
                                                    )}
                                                </div>
                                            </div>
                                        ))}

                                        <button
                                            onClick={() => { setShowNewAddressInput(true); setAddress(''); setCoordinates(undefined); setStatus('idle'); }}
                                            className="w-full py-4 border-2 border-dashed border-slate-200 rounded-2xl text-[10px] font-black uppercase text-slate-900 hover:text-[#f2642e] hover:border-[#f2642e] hover:bg-orange-50/30 transition-all mt-2 group flex items-center justify-center gap-2 italic"
                                        >
                                            <Plus size={14} className="group-hover:rotate-90 transition-transform" strokeWidth={3} />
                                            Agregar nueva ubicación manual
                                        </button>
                                    </div>
                                )}

                                {(showNewAddressInput || savedAddresses.length === 0) && (
                                    <div className="bg-white p-5 rounded-3xl border-2 border-slate-900 shadow-xl space-y-4 ui-pop">
                                        <div className="relative">
                                            <AddressAutocomplete
                                                onSelect={handleAddressSelect}
                                                placeholder="Ingresa tu dirección exacta..."
                                                defaultValue={address}
                                            />
                                            {loading && (
                                                <div className="absolute right-4 top-1/2 -translate-y-1/2">
                                                    <Loader2 className="animate-spin text-[#f2642e]" size={16} />
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex gap-2">
                                            <button
                                                onClick={() => handleAddNewAddress()}
                                                disabled={loading || !address}
                                                className="flex-1 bg-slate-900 text-white py-4 rounded-xl font-black text-[11px] uppercase tracking-widest hover:bg-black disabled:opacity-50 transition-all flex justify-center items-center gap-2 active:scale-95 italic"
                                            >
                                                {loading ? <Loader2 className="animate-spin" size={14} /> : 'Guardar y Confirmar Dirección'}
                                            </button>
                                            {savedAddresses.length > 0 && (
                                                <button
                                                    onClick={() => { setShowNewAddressInput(false); const def = savedAddresses.find(a => a.isDefault) || savedAddresses[0]; handleSelectSavedAddress(def); }}
                                                    className="px-4 py-4 bg-slate-100 text-slate-900 rounded-xl font-black text-[11px] uppercase tracking-widest hover:bg-slate-200 transition-all active:scale-95 italic"
                                                >
                                                    Atrás
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Quote Status */}
                        {status === 'ready' && shippingQuote && Number.isFinite(Number(shippingQuote.cost)) && (
                            <div className="bg-white p-4 rounded-2xl border border-green-100 flex justify-between items-center shadow-sm">
                                <div className="flex items-start gap-2 min-w-0">
                                    <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse mt-1.5 shrink-0" />
                                    <div className="min-w-0">
                                        <span className="font-bold text-xs text-green-700 block">Envío disponible</span>
                                        {shippingHint && (
                                            <span className="text-[10px] font-bold text-slate-800 block mt-0.5">{shippingHint}</span>
                                        )}
                                    </div>
                                </div>
                                <span className="font-black text-sm text-slate-900 shrink-0 ml-2">
                                    {Number(shippingQuote.cost) === 0 ? 'Gratis' : `$${Number(shippingQuote.cost).toLocaleString('es-CL')}`}
                                </span>
                            </div>
                        )}
                        {(status === 'out-of-range' || status === 'error') && shippingHint && (
                            <div className="bg-orange-50 p-3 rounded-xl border border-orange-100 text-xs font-bold text-orange-600">
                                {shippingHint}
                            </div>
                        )}

                        {/* Tipo de domicilio: Casa vs Departamento (obligatorio Nº depto para PedidosYa Envíos) */}
                        <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2.5">
                            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                                <button
                                    type="button"
                                    onClick={() => { setPropertyType('HOUSE'); setApartment(''); }}
                                    className={`py-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${propertyType === 'HOUSE'
                                        ? 'bg-white text-slate-900 shadow-sm'
                                        : 'text-slate-600 hover:text-slate-900'}`}
                                >
                                    Casa
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPropertyType('APARTMENT')}
                                    className={`py-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${propertyType === 'APARTMENT'
                                        ? 'bg-[#f2642e] text-white shadow-sm'
                                        : 'text-slate-600 hover:text-slate-900'}`}
                                >
                                    Departamento
                                </button>
                            </div>
                            <div className="ui-expand" data-open={propertyType === 'APARTMENT'}>
                                <div>
                                    <div className="pt-0.5">
                                        <input
                                            value={apartment}
                                            onChange={(e) => setApartment(e.target.value)}
                                            placeholder="Nº de departamento / piso / torre *"
                                            maxLength={60}
                                            tabIndex={propertyType === 'APARTMENT' ? 0 : -1}
                                            className="w-full bg-slate-50 rounded-xl px-4 py-3 text-base sm:text-sm font-bold text-slate-900 outline-none border border-orange-200 focus:ring-2 focus:ring-[#f2642e]"
                                        />
                                    </div>
                                </div>
                            </div>
                            <input
                                value={deliveryInstructions}
                                onChange={(e) => setDeliveryInstructions(e.target.value)}
                                placeholder="Indicaciones (opcional, ej: conserjería)"
                                maxLength={140}
                                className="w-full bg-slate-50 rounded-xl px-4 py-2.5 text-base sm:text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-[#f2642e]"
                            />
                        </div>
                    </div>}

                    {/* Programar pedido */}
                    {!closedByOwner && (
                        <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
                            {closedByHours ? (
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <Clock size={16} className="text-[#f2642e] shrink-0" />
                                        <span className="font-black text-xs uppercase text-slate-900 tracking-wide">Programar pedido</span>
                                    </div>
                                    <span className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-orange-50 text-[#f2642e] border border-orange-200 shrink-0">
                                        Fuera de horario
                                    </span>
                                </div>
                            ) : (
                                <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <Clock size={16} className="text-[#f2642e] shrink-0" />
                                        <span className="font-black text-xs uppercase text-slate-900 tracking-wide">Programar pedido</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={scheduleEnabled}
                                        onChange={(e) => {
                                            if (e.target.checked) enableScheduling();
                                            else {
                                                setScheduleEnabled(false);
                                                setScheduleDate('');
                                                setScheduleTime('');
                                            }
                                        }}
                                        className="w-5 h-5 accent-[#f2642e] shrink-0"
                                    />
                                </label>
                            )}
                            <div className="ui-expand" data-open={closedByHours || scheduleEnabled}>
                                <div>
                                <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
                                    <div className="grid grid-cols-[1.35fr_1fr] sm:grid-cols-2 gap-2.5">
                                        <div className="min-w-0">
                                            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 mb-1">Fecha</label>
                                            <input
                                                type="date"
                                                min={chileTodayYmd()}
                                                max={addDaysYmd(chileTodayYmd(), SCHEDULE_MAX_DAYS)}
                                                value={scheduleDate}
                                                onChange={(e) => {
                                                    const nextDate = e.target.value;
                                                    setScheduleDate(nextDate);
                                                    const info = buildScheduleSlotsForDate(nextDate, store?.days);
                                                    setScheduleTime(info.slots[0] || '');
                                                }}
                                                className="w-full max-w-full min-w-0 appearance-none bg-slate-50 rounded-xl px-3 py-2.5 text-base sm:text-sm font-bold text-slate-900 outline-none border border-slate-200 focus:border-[#f2642e]"
                                            />
                                        </div>
                                        <div className="min-w-0">
                                            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 mb-1">Hora</label>
                                            <select
                                                value={scheduleTime}
                                                onChange={(e) => setScheduleTime(e.target.value)}
                                                disabled={scheduleSlotsInfo.closedDay || scheduleSlotsInfo.slots.length === 0}
                                                className="w-full max-w-full min-w-0 bg-slate-50 rounded-xl px-3 py-2.5 text-base sm:text-sm font-bold text-slate-900 outline-none border border-slate-200 focus:border-[#f2642e] disabled:opacity-50"
                                            >
                                                {scheduleSlotsInfo.slots.length === 0 ? (
                                                    <option value="">Sin horas disponibles</option>
                                                ) : (
                                                    scheduleSlotsInfo.slots.map((slot) => (
                                                        <option key={slot} value={slot}>{slot}</option>
                                                    ))
                                                )}
                                            </select>
                                        </div>
                                    </div>
                                    {scheduleSlotsInfo.closedDay && (
                                        <p className="text-[11px] font-bold text-orange-600">
                                            Ese día no atendemos. Elige otra fecha.
                                        </p>
                                    )}
                                    {!scheduleSlotsInfo.closedDay && scheduleDate && scheduleSlotsInfo.slots.length === 0 && (
                                        <p className="text-[11px] font-bold text-orange-600">
                                            No quedan horarios disponibles para esta fecha (mínimo 1 h 15 min de anticipación). Prueba con mañana.
                                        </p>
                                    )}
                                </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Pickup info */}
                    {deliveryType === 'pickup' && (
                        <div className="bg-white p-3.5 rounded-2xl border border-green-100 flex items-start gap-2.5 shadow-sm">
                            <Store size={16} className="text-green-600 shrink-0 mt-0.5" />
                            <div>
                                <p className="font-black text-xs uppercase text-green-700">Retiro en Tienda</p>
                                <p className="text-xs font-medium text-slate-700 mt-0.5">{LOCATION.address}</p>
                            </div>
                        </div>
                    )}

                    {errorMsg && (
                        <div className="bg-red-50 border border-red-200 p-3 rounded-xl text-xs font-bold text-red-600">
                            {errorMsg}
                        </div>
                    )}
                    </>
                    ) : (
                    <>
                    {/* Resumen compacto de Entrega (con botón Editar) */}
                    <div className="bg-white px-4 py-3 rounded-2xl border border-slate-200 flex items-center justify-between gap-3">
                        <div className="min-w-0 text-xs">
                            <p className="font-black uppercase text-slate-900 truncate">
                                {deliveryType === 'delivery' ? 'Delivery' : 'Retiro en local'}
                                {scheduleEnabled && scheduleDate && scheduleTime ? ` · Prog ${scheduleDate.slice(8, 10)}/${scheduleDate.slice(5, 7)} ${scheduleTime}` : ''}
                            </p>
                            {deliveryType === 'delivery' && address && (
                                <p className="text-[11px] font-medium text-slate-600 truncate">
                                    {address}{aptChip ? ` · ${aptChip}` : ''}
                                </p>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => { setErrorMsg(''); goStep(2); }}
                            className="text-[10px] font-black uppercase tracking-wider text-[#f2642e] shrink-0"
                        >
                            Cambiar
                        </button>
                    </div>

                    <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2">
                        <p className="font-black text-xs uppercase text-slate-900">Tus datos</p>
                        <input value={contact.name} onChange={e => setContact(c => ({ ...c, name: e.target.value }))} placeholder="Nombre" autoComplete="name" className="w-full bg-slate-50 rounded-xl px-4 py-2.5 text-base sm:text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-[#f2642e]" />
                        <input value={contact.phone} onChange={e => setContact(c => ({ ...c, phone: e.target.value }))} placeholder="Teléfono" type="tel" autoComplete="tel" className="w-full bg-slate-50 rounded-xl px-4 py-2.5 text-base sm:text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-[#f2642e]" />
                        <input value={contact.email} onChange={e => setContact(c => ({ ...c, email: e.target.value }))} placeholder="Correo" type="email" autoComplete="email" className="w-full bg-slate-50 rounded-xl px-4 py-2.5 text-base sm:text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-[#f2642e]" />
                        {!isLoggedIn && (
                            <label className="flex items-center gap-2 pt-1 text-xs font-bold text-slate-900 cursor-pointer">
                                <input type="checkbox" checked={contact.marketing} onChange={e => setContact(c => ({ ...c, marketing: e.target.checked }))} className="w-4 h-4 accent-[#f2642e]" />
                                Quiero recibir promociones
                            </label>
                        )}
                    </div>

                    {errorMsg && (
                        <div className="bg-red-50 border border-red-200 p-3 rounded-xl text-xs font-bold text-red-600">
                            {errorMsg}
                        </div>
                    )}

                    {!appliedPromo ? (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void handleApplyPromo();
                            }}
                            className="space-y-1.5"
                        >
                            <div className="flex items-center gap-2 bg-white rounded-2xl border border-slate-200 p-1.5 pl-3 focus-within:border-slate-900 transition-colors">
                                <Tag size={15} className="text-slate-500 shrink-0" />
                                <input
                                    value={promoInput}
                                    onChange={(e) => {
                                        setPromoInput(e.target.value.toUpperCase());
                                        if (promoError) setPromoError('');
                                    }}
                                    placeholder="Código de descuento"
                                    disabled={items.length === 0 || promoLoading}
                                    className="min-w-0 flex-1 bg-transparent text-xs font-black uppercase tracking-wider text-slate-900 outline-none placeholder:normal-case placeholder:font-semibold placeholder:text-slate-400"
                                />
                                <button
                                    type="submit"
                                    disabled={!promoInput.trim() || items.length === 0 || promoLoading}
                                    className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-[10px] font-black uppercase tracking-wider hover:bg-[#f2642e] disabled:opacity-40 transition-colors shrink-0"
                                >
                                    {promoLoading ? <Loader2 size={14} className="animate-spin" /> : 'Aplicar'}
                                </button>
                            </div>
                            {promoError && (
                                <p className="text-[11px] font-bold text-red-600 px-1">{promoError}</p>
                            )}
                        </form>
                    ) : (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                                <div className="min-w-0">
                                    <p className="text-xs font-black uppercase tracking-wider text-emerald-900 truncate">
                                        {appliedPromo.code}
                                    </p>
                                    <p className="text-[11px] font-semibold text-emerald-700 truncate">
                                        {appliedPromo.message}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={clearAppliedPromo}
                                className="text-[10px] font-black uppercase text-slate-700 hover:text-red-600 px-2 py-1 rounded-lg shrink-0"
                            >
                                Quitar
                            </button>
                        </div>
                    )}

                    {isLoggedIn && (
                        <div className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${usePoints ? 'bg-orange-50/70 border-orange-300' : 'bg-white border-slate-200'}`}>
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${usePoints ? 'bg-[#f2642e] text-white' : 'bg-orange-50 text-[#f2642e]'}`}>
                                        <Sparkles size={15} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-xs font-black uppercase tracking-wide text-slate-900 leading-tight">Club Puntos</p>
                                        <p className="text-[11px] font-bold text-orange-700 leading-tight">
                                            Saldo: {availablePoints.toLocaleString('es-CL')} pts (${availablePoints.toLocaleString('es-CL')})
                                        </p>
                                    </div>
                                </div>
                                {canRedeemPoints && (
                                    <button
                                        type="button"
                                        onClick={toggleUsePoints}
                                        className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider shrink-0 transition-colors ${usePoints
                                            ? 'bg-slate-900 text-white hover:bg-slate-700'
                                            : 'bg-[#f2642e] text-white hover:bg-[#d9501d]'}`}
                                    >
                                        {usePoints ? 'Quitar' : 'Canjear'}
                                    </button>
                                )}
                            </div>

                            {appliedPromo ? (
                                <p className="text-[11px] font-semibold text-slate-600">
                                    Tienes un cupón aplicado. Los puntos no son acumulables con cupones de descuento.
                                </p>
                            ) : availablePoints < LOYALTY.minRedemption ? (
                                <p className="text-[11px] font-semibold text-slate-600">
                                    Te faltan {(LOYALTY.minRedemption - availablePoints).toLocaleString('es-CL')} pts para canjear (mínimo {LOYALTY.minRedemption.toLocaleString('es-CL')} pts).
                                </p>
                            ) : maxPointsByOrder < LOYALTY.minRedemption ? (
                                <p className="text-[11px] font-semibold text-slate-600">
                                    Agrega al menos ${(LOYALTY.minRedemption * 2).toLocaleString('es-CL')} en productos para canjear puntos (máx. {Math.round(LOYALTY.maxRedemptionPercent * 100)}%).
                                </p>
                            ) : usePoints ? (
                                <div className="space-y-1.5 pt-1 border-t border-orange-200/70">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="number"
                                            inputMode="numeric"
                                            min={LOYALTY.minRedemption}
                                            max={maxRedeemablePoints}
                                            step={100}
                                            value={pointsInput}
                                            onChange={(e) => {
                                                setPointsInput(e.target.value.replace(/[^\d]/g, ''));
                                                setPreferenceId(null);
                                            }}
                                            className="min-w-0 flex-1 bg-white rounded-xl px-3 py-2 text-sm font-black text-slate-900 border border-orange-200 outline-none focus:border-[#f2642e]"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPointsInput(String(maxRedeemablePoints));
                                                setPreferenceId(null);
                                            }}
                                            className="px-3 py-2 rounded-xl bg-white border border-orange-200 text-[10px] font-black uppercase tracking-wider text-orange-700 hover:bg-orange-100 shrink-0"
                                        >
                                            Máx ({maxRedeemablePoints.toLocaleString('es-CL')})
                                        </button>
                                    </div>
                                    {pointsError ? (
                                        <p className="text-[11px] font-bold text-red-600">{pointsError}</p>
                                    ) : (
                                        <p className="text-[11px] font-semibold text-orange-900/80">
                                            Descuento: -${appliedPoints.toLocaleString('es-CL')} · Máx. {Math.round(LOYALTY.maxRedemptionPercent * 100)}% del subtotal (no cubre envío).
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <p className="text-[11px] font-semibold text-slate-600">
                                    Puedes usar hasta {maxRedeemablePoints.toLocaleString('es-CL')} pts (-${maxRedeemablePoints.toLocaleString('es-CL')}) en este pedido.
                                </p>
                            )}
                        </div>
                    )}

                    <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-1.5">
                        <div className="flex justify-between text-xs font-bold uppercase text-slate-700">
                            <span>Subtotal</span>
                            <span>${total.toLocaleString('es-CL')}</span>
                        </div>
                        {promoDiscount > 0 && (
                            <div className="flex justify-between text-xs font-bold uppercase text-emerald-700">
                                <span>Descuento ({appliedPromo?.code})</span>
                                <span>-${promoDiscount.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        {appliedPoints > 0 && (
                            <div className="flex justify-between text-xs font-bold uppercase text-[#f2642e]">
                                <span>Canje Club Puntos ({appliedPoints.toLocaleString('es-CL')} pts)</span>
                                <span>-${appliedPoints.toLocaleString('es-CL')}</span>
                            </div>
                        )}
                        <div className="flex justify-between text-xs font-bold uppercase text-slate-700">
                            <span>Envío</span>
                            <span>
                                {deliveryType === 'pickup'
                                    ? 'Gratis (Retiro)'
                                    : appliedPromo?.freeShipping
                                    ? 'Gratis (Cupón)'
                                    : shippingQuote && Number.isFinite(Number(shippingQuote.cost))
                                    ? Number(shippingQuote.cost) === 0
                                        ? 'Gratis'
                                        : `$${Number(shippingQuote.cost).toLocaleString('es-CL')}`
                                    : '--'}
                            </span>
                        </div>
                        <div className="flex justify-between items-end border-t border-slate-100 pt-2.5 mt-1">
                            <span className="text-xs font-black uppercase text-slate-900">Total a Pagar</span>
                            <span className="text-3xl font-[900] text-[#f2642e] tracking-tighter leading-none">${finalTotal.toLocaleString('es-CL')}</span>
                        </div>
                        {isLoggedIn && pointsToEarnPreview > 0 && (
                            <p className="text-[10px] font-bold text-orange-700 text-right pt-1">
                                Con esta compra sumas +{pointsToEarnPreview.toLocaleString('es-CL')} pts (4%)
                            </p>
                        )}
                    </div>

                    {preferenceId && (
                        <div className="ui-pop">
                            <div className="bg-white p-4 rounded-2xl border-2 border-[#009EE3] shadow-xl shadow-blue-100/50 space-y-3">
                                <div className="flex items-center justify-between">
                                    <p className="text-[10px] font-black uppercase text-[#009EE3] tracking-widest italic">Finalizar Pago</p>
                                    <button
                                        type="button"
                                        onClick={() => { setPreferenceId(null); setStatus('ready'); }}
                                        className="text-[9px] font-black uppercase text-slate-900 hover:text-red-500 transition-colors"
                                    >
                                        Cancelar
                                    </button>
                                </div>
                                <Wallet
                                    initialization={{ preferenceId, redirectMode: 'self' }}
                                    customization={{ valueProp: 'security_safety' }}
                                />
                            </div>
                        </div>
                    )}
                    </>
                    )}
                    </div>
                    </div>

                    {/* Fixed Bottom Action Footer (sin scroll para llegar al botón!) */}
                    {!preferenceId && (
                        <div className="shrink-0 bg-white border-t border-slate-200 px-5 md:px-6 py-3.5 space-y-2">
                            {step !== 3 ? (
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => { setErrorMsg(''); goStep(1); }}
                                        className="md:hidden px-3.5 py-3.5 rounded-2xl bg-slate-100 text-slate-900 font-black text-xs uppercase flex items-center gap-1 shrink-0 active:scale-[0.97] transition-transform"
                                    >
                                        <ChevronLeft size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={goNextFromDelivery}
                                        disabled={!closedByOwner && !(closedByHours && !scheduleEnabled) && (items.length === 0 || loading)}
                                        className={`flex-1 py-4 rounded-2xl font-black text-xs md:text-sm uppercase tracking-widest transition-all active:scale-[0.98] flex items-center justify-center gap-2 ${!closedByOwner && items.length > 0
                                            ? 'bg-slate-900 text-white hover:bg-[#f2642e] shadow-lg'
                                            : closedByOwner
                                                ? 'bg-slate-900 text-white'
                                                : 'bg-slate-200 text-slate-400 cursor-not-allowed'}`}
                                    >
                                        <span className="italic">
                                            {closedByOwner
                                                ? 'No estamos atendiendo'
                                                : closedByHours && !scheduleEnabled
                                                    ? 'Programar pedido'
                                                    : 'Continuar'}
                                        </span>
                                        {!closedByOwner && <ArrowRight size={16} strokeWidth={3} />}
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => { setErrorMsg(''); goStep(2); }}
                                            className="px-3.5 py-4 rounded-2xl bg-slate-100 text-slate-900 font-black text-xs uppercase flex items-center gap-1 shrink-0 active:scale-[0.97] transition-transform"
                                            aria-label="Volver"
                                        >
                                            <ChevronLeft size={16} />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={closedByOwner ? () => setShowClosedPopup(true) : handlePreparePayment}
                                            disabled={!closedByOwner && (!canPay || loading || items.length === 0 || (scheduleEnabled && !scheduledIso))}
                                            className={`flex-1 py-4 rounded-2xl font-black text-sm uppercase tracking-widest shadow-xl transition-all active:scale-[0.98] flex items-center justify-center gap-2 group ${!closedByOwner && canPay && items.length > 0 && (!scheduleEnabled || !!scheduledIso)
                                                ? USES_MERCADO_PAGO
                                                    ? 'bg-[#009EE3] text-white hover:bg-[#0089C7]'
                                                    : 'bg-[#f2642e] text-white hover:bg-[#d9551f]'
                                                : 'bg-slate-200 text-slate-500 cursor-not-allowed'}`}
                                        >
                                            {loading ? (
                                                <Loader2 className="animate-spin" size={18} />
                                            ) : (
                                                <>
                                                    <span className="italic">Proceder al pago</span>
                                                    <ArrowRight size={16} strokeWidth={3} className="group-hover:translate-x-1 transition-transform" />
                                                </>
                                            )}
                                        </button>
                                    </div>
                                    <div className="flex items-center justify-center gap-2 pt-0.5">
                                        {USES_MERCADO_PAGO && <img src="/assets/mercadopago/horizontal.svg" alt="Mercado Pago" className="h-4 object-contain" />}
                                        <p className="text-[8px] font-black uppercase text-slate-600 tracking-[0.2em] italic">Transacción segura</p>
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                    </>
                    )}
                </div>
            </div>
        </div>
        {showClosedPopup && closed && (
            <div className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4 ui-backdrop">
                <div className="w-full max-w-md bg-white rounded-[2rem] p-6 md:p-8 space-y-5 max-h-[85vh] overflow-y-auto shadow-2xl ui-sheet">
                    <div className="flex justify-between items-start gap-3">
                        <div className="w-14 h-14 rounded-2xl bg-orange-50 text-[#f2642e] flex items-center justify-center">
                            <Clock size={28} />
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowClosedPopup(false)}
                            className="p-2 rounded-xl bg-slate-100 text-slate-800 hover:bg-slate-200"
                            aria-label="Cerrar"
                        >
                            <X size={18} />
                        </button>
                    </div>
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-orange-500 mb-2">
                            {closedByOwner ? 'Pedidos web pausados' : 'Fuera de horario'}
                        </p>
                        <h2 className="text-2xl md:text-3xl font-black italic uppercase tracking-tighter text-slate-900 leading-none">
                            Ahora no estamos atendiendo pedidos online
                        </h2>
                        <p className="mt-3 text-sm font-bold text-slate-800 leading-relaxed">
                            {closedByHours
                                ? store?.closedToday || !store?.opensAt
                                    ? `Hoy${store?.todayLabel ? ` (${store.todayLabel})` : ''} no estamos recibiendo pedidos web. Visítanos en ${LOCATION.address} o síguenos en redes para novedades y promos.`
                                    : `Recibimos pedidos web de ${store?.opensAt} a ${store?.closesAt}. Mientras tanto, visitanos en ${LOCATION.address} o síguenos en redes para novedades y promos.`
                                : `Por ahora la tienda online está cerrada. Visítanos en ${LOCATION.address} y mantente atento a nuestras redes sociales.`}
                        </p>
                    </div>
                    {closedByHours && !store?.closedToday && store?.opensAt && (
                        <div className="bg-slate-50 rounded-2xl px-4 py-3 flex items-center gap-3 border border-slate-100">
                            <Clock size={18} className="text-[#f2642e] shrink-0" />
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-widest text-slate-800">Horario pedidos web</p>
                                <p className="text-sm font-black text-slate-900">{store?.opensAt} – {store?.closesAt}</p>
                            </div>
                        </div>
                    )}
                    <a
                        href={INSTAGRAM_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 bg-slate-900 text-white px-6 py-4 rounded-2xl font-black uppercase text-[11px] tracking-widest hover:bg-slate-800 transition-colors"
                    >
                        <Instagram size={18} />
                        {INSTAGRAM_HANDLE}
                    </a>
                    {closedByHours && (
                        <button
                            type="button"
                            onClick={() => {
                                enableScheduling();
                                setShowClosedPopup(false);
                                if (items.length > 0) setStep(2);
                            }}
                            className="w-full py-4 rounded-2xl bg-[#f2642e] text-white font-black uppercase italic tracking-tight hover:bg-[#d9551f] transition-colors"
                        >
                            Programar pedido
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => { setShowClosedPopup(false); onClose(); }}
                        className={`w-full py-4 rounded-2xl font-black uppercase italic tracking-tight transition-colors ${closedByHours
                            ? 'bg-slate-100 text-slate-900 hover:bg-slate-200'
                            : 'bg-[#f2642e] text-white hover:bg-[#d9551f]'}`}
                    >
                        Entendido
                    </button>
                    <p className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-800">
                        Cevichería · {LOCATION.city}
                    </p>
                </div>
            </div>
        )}
        {showConfirmPopup && (
            <div className="fixed inset-0 z-[120] bg-black/70 flex items-end sm:items-center justify-center p-4 ui-backdrop">
                <div className="w-full max-w-md bg-white rounded-[2rem] p-6 space-y-4 max-h-[85dvh] overflow-y-auto ui-sheet">
                    <p className="text-[10px] font-black uppercase tracking-widest text-orange-500">Mesa {tableSession?.tableNumber}</p>
                    <h2 className="text-2xl font-black italic uppercase tracking-tighter">
                        {isFirstPlate ? 'Confirma tu primer plato' : 'Confirma tu pedido'}
                    </h2>
                    <p className="text-sm font-bold text-slate-900">
                        Revisa cantidad, precio e ingredientes. Si está bien, va a cocina.
                    </p>
                    {items.map((item) => (
                        <div key={item.tempId} className="border-b border-slate-100 pb-3">
                            <div className="flex justify-between gap-2">
                                <p className="text-sm font-black uppercase italic">{saleLineTitle(item.name, item.quantity, item.modifiers)}</p>
                                <p className="text-sm font-black shrink-0">${(item.price * item.quantity).toLocaleString('es-CL')}</p>
                            </div>
                            {item.modifiers?.dynamicSelections?.filter((g: any) => !g.priceIsFinal).map((g: any) =>
                                g.selectedOptions?.map((o: any, i: number) => (
                                    <p key={`${g.groupId}-${i}`} className="text-xs font-bold text-slate-900">+ {cleanModifierLabel(g.displayName || g.groupName)}: {o.name}</p>
                                ))
                            )}
                            {item.modifiers?.selectedProteinNames?.map((n: string, i: number) => (
                                <p key={`p-${i}`} className="text-xs font-bold text-slate-900">+ {n}</p>
                            ))}
                            {item.modifiers?.removedIngredients?.map((n: string, i: number) => (
                                <p key={`r-${i}`} className="text-xs font-bold text-red-500">Sin {n}</p>
                            ))}
                        </div>
                    ))}
                    <div className="flex justify-between items-end">
                        <span className="text-sm font-black uppercase">Total</span>
                        <span className="text-3xl font-black italic text-[#f2642e]">${total.toLocaleString('es-CL')}</span>
                    </div>
                    {errorMsg && <p className="text-xs font-bold text-red-600">{errorMsg}</p>}
                    <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setShowConfirmPopup(false)} className="py-4 rounded-2xl bg-slate-100 font-black uppercase italic">
                            Volver
                        </button>
                        <button
                            type="button"
                            disabled={loading}
                            onClick={sendToTableAccount}
                            className="py-4 rounded-2xl bg-orange-500 text-white font-black uppercase italic"
                        >
                            {loading ? <Loader2 className="animate-spin mx-auto" size={20} /> : 'Sí, enviar'}
                        </button>
                    </div>
                </div>
            </div>
        )}
        </>
    );
}
