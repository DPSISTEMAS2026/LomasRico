
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { BrevoService } from '../mail/brevo.service';
import { orderDeliveryPinHtml, orderOnTheWayHtml } from '../mail/order-email';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service';
import { ShippingQuoteDto, ShippingQuoteResponse } from './dto/shipping-quote.dto';

/** Punto central = local (General Cruz 92, Concepción). */
const LOCATION = {
    address: 'General Cruz 92, Concepción, Chile',
    city: 'Concepción',
    lat: -36.8211,
    lng: -73.0603,
    maxDeliveryRadiusKm: 12,
} as const;

/** Tramos: distancia <= maxKm. freeFrom es el subtotal desde el cual ese tramo sale gratis. */
const SHIPPING_BANDS = [
    { maxKm: 3.5, cost: 2000, freeFrom: 20000, label: 'Despacho 0–3,5 km' },
    { maxKm: 7.5, cost: 3500, freeFrom: 30000, label: 'Despacho 3,5–7,5 km' },
    { maxKm: 9.5, cost: 4000, freeFrom: 40000, label: 'Despacho 7,5–9,5 km' },
    { maxKm: 12, cost: 5500, freeFrom: 48000, label: 'Despacho 9,5–12 km' },
] as const;

/** Comunas del Gran Concepción que no son la comuna Concepción. */
const OUTSIDE_COMUNA_HINTS = [
    'talcahuano',
    'san pedro de la paz',
    'san pedro',
    'chiguayante',
    'hualpen',
    'hualpén',
    'penco',
    'tome',
    'tomé',
    'lota',
    'coronel',
    'hualqui',
    'florida',
    'santa juana',
    'arauco',
    'cabrero',
    'los angeles',
    'los ángeles',
];

function priceForDistance(distanceKm: number): (typeof SHIPPING_BANDS)[number] | null {
    const d = Math.max(0, Number(distanceKm) || 0);
    for (const band of SHIPPING_BANDS) {
        if (d <= band.maxKm) return band;
    }
    return null;
}

function clp(amount: number) {
    return `$${String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** El gratis depende del tramo: más lejos, más alto el monto. */
function applyFreeShipping(
    band: { cost: number; label: string; freeFrom: number },
    cartSubtotal: number,
): { cost: number; label: string; courierFee: number } {
    const sub = Math.max(0, Math.round(Number(cartSubtotal) || 0));
    if (sub >= band.freeFrom) {
        return { cost: 0, courierFee: band.cost, label: `Despacho gratis (compra sobre ${clp(band.freeFrom)})` };
    }
    return { cost: band.cost, courierFee: band.cost, label: band.label };
}

function etaForDistance(distanceKm: number): string {
    if (distanceKm <= 3.5) return '25-40 min';
    if (distanceKm <= 7.5) return '35-50 min';
    if (distanceKm <= 9.5) return '40-55 min';
    return '50-70 min';
}

function normalizeText(raw: string) {
    return String(raw || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '');
}

@Injectable()
export class ShippingService implements OnModuleInit {
    private readonly logger = new Logger(ShippingService.name);
    private readonly ORIGIN_COORDS = { lat: LOCATION.lat, lng: LOCATION.lng };
    private readonly ORIGIN_ADDRESS = LOCATION.address;
    private maxDistanceKm: number = LOCATION.maxDeliveryRadiusKm;

    private readonly PEDIDOSYA_API_URL = process.env.PEDIDOSYA_API_URL || 'https://api.pedidosya.com/v1';
    private readonly PEDIDOSYA_TOKEN = process.env.PEDIDOSYA_TOKEN;
    private readonly PREPARATION_TIME_MINS = 20;

    private deliveryMode: 'EXTERNAL' | 'INTERNAL' = 'INTERNAL';
    private readonly riderLocks = new Set<string>();
    private readonly pickupPhone = '+56974342276';

    constructor(
        private readonly prisma: PrismaService,
        @Optional() private readonly brevo?: BrevoService,
        @Optional() private readonly telegram?: TelegramNotifierService,
    ) {}

    onModuleInit() {
        const isProd = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';
        if (this.PEDIDOSYA_TOKEN && (isProd || process.env.PEDIDOSYA_WEBHOOK_URL)) {
            void this.ensurePedidosYaWebhookRegistered();
        }
    }

    getPedidosYaWebhookSecret(): string {
        return (process.env.PEDIDOSYA_WEBHOOK_SECRET || process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    }

    async getPedidosYaWebhookConfig() {
        if (!this.PEDIDOSYA_TOKEN) return { configured: false, reason: 'Sin PEDIDOSYA_TOKEN' };
        const res = await fetch('https://courier-api.pedidosya.com/v3/webhooks-configuration', {
            headers: {
                Authorization: `Bearer ${this.PEDIDOSYA_TOKEN}`,
                Accept: 'application/json',
            },
            signal: AbortSignal.timeout(8_000),
        });
        const json = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data: json };
    }

    async ensurePedidosYaWebhookRegistered() {
        if (!this.PEDIDOSYA_TOKEN) return;
        const callbackUrl = (process.env.PEDIDOSYA_WEBHOOK_URL || 'https://api.lomasrico.cl/shipping/webhooks/pedidosya').trim();
        const authKey = this.getPedidosYaWebhookSecret();
        try {
            const current = await this.getPedidosYaWebhookConfig();
            const existingList: any[] = Array.isArray(current?.data?.webhooksConfiguration)
                ? current.data.webhooksConfiguration
                : [];
            const alreadyRegistered = existingList.some(
                (cfg) =>
                    String(cfg?.topic || '').toUpperCase() === 'SHIPPING_STATUS' &&
                    Array.isArray(cfg?.urls) &&
                    cfg.urls.some((u: any) => String(u?.url || '').trim() === callbackUrl),
            );
            if (alreadyRegistered) {
                this.logger.log(`[SHIPPING] Webhook PedidosYa ya registrado en ${callbackUrl}`);
                return;
            }

            const body = {
                webhooksConfiguration: [
                    {
                        isTest: false,
                        topic: 'SHIPPING_STATUS',
                        notificationType: 'WEBHOOK',
                        urls: [
                            {
                                url: callbackUrl,
                                ...(authKey ? { authorizationKey: authKey } : {}),
                            },
                        ],
                    },
                ],
            };
            const res = await fetch('https://courier-api.pedidosya.com/v3/webhooks-configuration', {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${this.PEDIDOSYA_TOKEN}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10_000),
            });
            const text = await res.text();
            if (!res.ok) {
                this.logger.warn(`[SHIPPING] PUT /v3/webhooks-configuration falló (${res.status}): ${text.slice(0, 240)}`);
                return;
            }
            this.logger.log(`[SHIPPING] 🔗 Webhook PedidosYa registrado en ${callbackUrl}`);
        } catch (err: any) {
            this.logger.warn(`[SHIPPING] ensurePedidosYaWebhookRegistered warning: ${err?.message || err}`);
        }
    }

    /**
     * Recibe eventos en vivo de PedidosYa Envíos (cambios de estado, cancelaciones y PIN si viene en el evento).
     */
    async handlePedidosYaWebhook(payload: any) {
        if (!payload || typeof payload !== 'object') return;
        const shippingId = String(payload.id || payload.shippingId || payload.data?.shippingId || '').trim();
        const referenceId = String(payload.referenceId || payload.data?.referenceId || '').trim();
        const topic = String(payload.topic || '').trim();
        const data = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, any>;
        const nextStatus = String(data.status || payload.status || '').toUpperCase().trim();
        const cancelReason = String(data.cancelReason || data.cancelCode || '').trim() || null;

        // Capturar PIN de 4 dígitos si PedidosYa lo incluye en cualquier campo estándar del payload
        const rawPin =
            data.pin ??
            data.deliveryPin ??
            data.secureCode ??
            data.proofOfDelivery?.pin ??
            payload.pin ??
            payload.deliveryPin ??
            null;
        const pin = rawPin !== null && rawPin !== undefined && String(rawPin).trim()
            ? String(rawPin).trim()
            : null;

        const riderObj = data.driver || data.courier || data.rider || payload.driver || null;
        const riderName =
            (typeof riderObj?.name === 'string' && riderObj.name.trim()) ||
            [riderObj?.firstName, riderObj?.lastName].filter(Boolean).join(' ').trim() ||
            null;

        this.logger.log(
            `[SHIPPING_WEBHOOK] topic=${topic || '-'} id=${shippingId || '-'} ref=${referenceId || '-'} status=${nextStatus || '-'} pin=${pin ? 'SI' : 'NO'} raw=${JSON.stringify(payload).slice(0, 350)}`,
        );

        // Buscar la venta por referenceId (ej. "#2439") o por shippingId en los últimos 3 días
        let sale: any = null;
        if (referenceId) {
            const cleanRef = referenceId.replace(/^#/, '');
            sale = await this.prisma.sale.findFirst({
                where: {
                    OR: [{ code: referenceId }, { code: `#${cleanRef}` }, { code: cleanRef }],
                },
                include: { items: { include: { sellingProduct: { select: { name: true } } } } },
                orderBy: { createdAt: 'desc' },
            });
        }
        if (!sale && shippingId) {
            const recent = await this.prisma.sale.findMany({
                where: {
                    fulfillmentType: 'DELIVERY',
                    createdAt: { gte: new Date(Date.now() - 3 * 24 * 3_600_000) },
                },
                include: { items: { include: { sellingProduct: { select: { name: true } } } } },
                orderBy: { createdAt: 'desc' },
                take: 80,
            });
            sale = recent.find((s: any) => String((s.shippingData as any)?.pedidosYa?.shippingId || '') === shippingId) || null;
        }

        if (!sale) {
            this.logger.warn(`[SHIPPING_WEBHOOK] Venta no encontrada para shippingId=${shippingId} ref=${referenceId}`);
            return;
        }

        const ship = (sale.shippingData && typeof sale.shippingData === 'object' ? { ...(sale.shippingData as any) } : {}) as Record<string, any>;
        const prevPy = (ship.pedidosYa && typeof ship.pedidosYa === 'object' ? { ...ship.pedidosYa } : {}) as Record<string, any>;
        const prevStatus = String(prevPy.status || '').toUpperCase();
        const prevPin = prevPy.pin ? String(prevPy.pin) : null;

        const nextPy: Record<string, any> = {
            ...prevPy,
            ...(shippingId ? { shippingId } : {}),
            ...(nextStatus ? { status: nextStatus } : {}),
            ...(pin ? { pin } : {}),
            ...(riderName ? { riderName } : {}),
            ...(cancelReason ? { cancelReason } : {}),
            ...(data.shareLocationUrl ? { shareLink: data.shareLocationUrl } : {}),
            ...(data.confirmationCode ? { confirmationCode: String(data.confirmationCode) } : {}),
            lastWebhookAt: new Date().toISOString(),
        };

        const markSaleCompleted = nextStatus === 'COMPLETED' && sale.status !== 'COMPLETED' && sale.status !== 'CANCELLED';

        await this.prisma.sale.update({
            where: { id: sale.id },
            data: {
                shippingData: { ...ship, pedidosYa: nextPy } as any,
                ...(markSaleCompleted ? { status: 'COMPLETED' } : {}),
            },
        });

        const contact = ship.contact || {};
        const customerEmail = String(contact.email || '').trim();
        const customerName = String(contact.name || '').trim() || undefined;
        const customerPhone = String(contact.phone || '').trim() || null;

        // 1. Si llegó PIN nuevo: enviar correo inmediato al cliente + alerta Telegram
        if (pin && pin !== prevPin) {
            if (customerEmail && this.brevo?.isConfigured()) {
                void this.brevo
                    .sendTransactional(
                        customerEmail,
                        customerName || customerEmail,
                        `PIN de entrega (${pin}) para tu pedido ${sale.code}`,
                        orderDeliveryPinHtml(sale, customerName, pin, nextPy.shareLink || null),
                    )
                    .catch((e: any) => this.logger.warn(`[SHIPPING_WEBHOOK] Error enviando PIN por correo: ${e?.message}`));
            }
            void this.telegram?.notifyPedidosYaEvent({
                kind: 'PIN',
                saleCode: sale.code,
                customerName,
                customerPhone,
                pin,
                confirmationCode: nextPy.confirmationCode || null,
                shareLink: nextPy.shareLink || null,
            });
        }

        // 2. Si PedidosYa canceló el repartidor: alerta urgente en Telegram
        if (nextStatus === 'CANCELLED' && prevStatus !== 'CANCELLED') {
            void this.telegram?.notifyPedidosYaEvent({
                kind: 'CANCELLED',
                saleCode: sale.code,
                customerName,
                customerPhone,
                cancelReason,
                confirmationCode: nextPy.confirmationCode || null,
            });
        }

        // 3. Si el rider retiró el pedido (PICKED_UP): avisar por correo al cliente si aún no se avisó + Telegram
        if (nextStatus === 'PICKED_UP' && prevStatus !== 'PICKED_UP') {
            if (customerEmail && !prevPy.trackingEmailSentAt && this.brevo?.isConfigured()) {
                void this.brevo
                    .sendTransactional(
                        customerEmail,
                        customerName || customerEmail,
                        `Tu pedido ${sale.code} ya va en camino`,
                        orderOnTheWayHtml(sale, customerName, {
                            shareLink: nextPy.shareLink || null,
                            confirmationCode: nextPy.confirmationCode || null,
                            pin: nextPy.pin || null,
                        }),
                    )
                    .then(() =>
                        this.prisma.sale.update({
                            where: { id: sale.id },
                            data: {
                                shippingData: {
                                    ...ship,
                                    pedidosYa: { ...nextPy, trackingEmailSentAt: new Date().toISOString() },
                                } as any,
                            },
                        }),
                    )
                    .catch((e: any) => this.logger.warn(`[SHIPPING_WEBHOOK] Error enviando correo PICKED_UP: ${e?.message}`));
            }
            void this.telegram?.notifyPedidosYaEvent({
                kind: 'PICKED_UP',
                saleCode: sale.code,
                customerName,
                customerPhone,
                riderName,
                confirmationCode: nextPy.confirmationCode || null,
                shareLink: nextPy.shareLink || null,
            });
        }
    }

    setDeliveryMode(mode: 'EXTERNAL' | 'INTERNAL') {
        this.deliveryMode = mode;
        this.logger.log(`[SHIPPING] Modo de despacho cambiado a: ${mode}`);
        return { mode: this.deliveryMode };
    }

    getDeliveryMode() {
        return {
            mode: this.deliveryMode,
            maxDistanceKm: this.maxDistanceKm,
            origin: { ...this.ORIGIN_COORDS, address: this.ORIGIN_ADDRESS },
            bands: SHIPPING_BANDS,
        };
    }

    setMaxDistance(km: number) {
        this.maxDistanceKm = Math.max(1, Math.min(km, 80));
        this.logger.log(`[SHIPPING] Radio de delivery cambiado a: ${this.maxDistanceKm}km`);
        return { maxDistanceKm: this.maxDistanceKm };
    }

    async calculateQuote(dto: ShippingQuoteDto): Promise<ShippingQuoteResponse> {
        const { address, channel, coordinates } = dto;
        const cartSubtotal = Number((dto as any).cartSubtotal ?? (dto as any).subtotal ?? 0);

        this.logger.log(`[QUOTE] Address: "${address}" | Channel: ${channel} | Coords: ${coordinates ? `${coordinates.lat},${coordinates.lng}` : 'NONE'} | Subtotal: ${cartSubtotal}`);

        const hasCoords = !!coordinates && Number.isFinite(Number(coordinates.lat)) && Number.isFinite(Number(coordinates.lng));
        if (!hasCoords && channel === 'WEB') {
            return {
                valid: false,
                distanceKm: 0,
                cost: 0,
                deliveryTimeEstimate: 'N/A',
                reason: 'Elige tu dirección desde la lista de sugerencias para calcular el despacho.',
            };
        }

        let distanceKm = 0;
        if (hasCoords && coordinates) {
            distanceKm = this.calculateDistance(this.ORIGIN_COORDS.lat, this.ORIGIN_COORDS.lng, coordinates.lat, coordinates.lng);
        } else {
            distanceKm = await this.mockDistanceCalculation(address);
        }

        const limit = Math.min(this.maxDistanceKm, LOCATION.maxDeliveryRadiusKm);
        if (distanceKm > limit && channel !== 'POS') {
            return {
                valid: false,
                distanceKm,
                cost: 0,
                deliveryTimeEstimate: 'N/A',
                reason: `Estás fuera de nuestra zona de despacho (${distanceKm.toFixed(1)} km; máximo ${limit} km). Prueba con retiro en tienda.`,
            };
        }

        const band = priceForDistance(distanceKm);
        if (!band && channel !== 'POS') {
            return {
                valid: false,
                distanceKm,
                cost: 0,
                deliveryTimeEstimate: 'N/A',
                reason: `Estás fuera de nuestra zona de despacho (${distanceKm.toFixed(1)} km; máximo ${LOCATION.maxDeliveryRadiusKm} km). Prueba con retiro en tienda.`,
            };
        }

        // POS fuera de radio: último tramo
        const baseBand = band || SHIPPING_BANDS[SHIPPING_BANDS.length - 1];
        const priced = applyFreeShipping(
            distanceKm > LOCATION.maxDeliveryRadiusKm
                ? { ...baseBand, label: `${baseBand.label} (fuera de radio, POS)` }
                : baseBand,
            cartSubtotal,
        );

        this.logger.log(`[QUOTE] Origin ${this.ORIGIN_COORDS.lat},${this.ORIGIN_COORDS.lng} → ${distanceKm}km | ${priced.label} | $${priced.cost}`);

        return {
            valid: true,
            cost: priced.cost,
            courierFee: priced.courierFee,
            deliveryTimeEstimate: etaForDistance(Math.min(distanceKm, LOCATION.maxDeliveryRadiusKm)),
            estimateId: `band-${Date.now()}`,
            distanceKm,
            reason: priced.cost === 0 ? priced.label : `${priced.label} · ${distanceKm.toFixed(1)} km`,
        };
    }

    /** Comuna Concepción (no todo el Gran Concepción). */
    isInConcepcion(address: string, city?: string, distanceKm?: number): boolean {
        const text = normalizeText(`${address} ${city || ''}`);
        if (OUTSIDE_COMUNA_HINTS.some((hint) => text.includes(normalizeText(hint)))) {
            return false;
        }
        if (text.includes('concepcion')) return true;
        // Sin comuna clara: tramo cercano (≤3,5 km) se trata como Concepción
        if (typeof distanceKm === 'number' && distanceKm > 0 && distanceKm <= 3.5) return true;
        return false;
    }

    private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
        const R = 6371;
        const dLat = this.deg2rad(lat2 - lat1);
        const dLon = this.deg2rad(lon2 - lon1);
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(this.deg2rad(lat1)) * Math.cos(this.deg2rad(lat2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return parseFloat((R * c).toFixed(2));
    }

    private deg2rad(deg: number): number {
        return deg * (Math.PI / 180);
    }

    /** Fallback sin coords (POS): estima por texto; con Google activo debería usarse coords. */
    private async mockDistanceCalculation(address: string): Promise<number> {
        const text = normalizeText(address);
        if (text.includes('talcahuano') || text.includes('san pedro') || text.includes('chiguayante')) return 8;
        if (text.includes('hualpen') || text.includes('hualpén') || text.includes('penco')) return 10;
        if (text.includes('concepcion')) return 2.5;
        return 6;
    }

    /** Pide un rider real. No toca el total, el pago ni la caja. */
    async requestRider(saleId: string) {
        if (!this.PEDIDOSYA_TOKEN) throw new BadRequestException('Falta el token de PedidosYa Envíos en el servidor');
        if (this.riderLocks.has(saleId)) throw new BadRequestException('Ya se está pidiendo el repartidor de este pedido');
        this.riderLocks.add(saleId);
        try {
            const sale = await this.prisma.sale.findUnique({
                where: { id: saleId },
                include: { items: { include: { sellingProduct: { select: { name: true } } } } },
            });
            if (!sale) throw new NotFoundException('Pedido no encontrado');
            if (sale.status === 'CANCELLED') throw new BadRequestException('El pedido está anulado');
            const ship = (sale.shippingData && typeof sale.shippingData === 'object' ? sale.shippingData : {}) as Record<string, any>;
            if (ship.pedidosYa?.shippingId) {
                return { ok: true, already: true, ...ship.pedidosYa };
            }
            if (sale.fulfillmentType !== 'DELIVERY') {
                throw new BadRequestException('Este pedido es retiro o mesa. PedidosYa necesita una dirección de entrega.');
            }
            const address = String(ship.address || '').trim();
            const phone = toPyPhone(ship.contact?.phone);
            if (!address) throw new BadRequestException('El pedido no tiene dirección de entrega');
            if (!phone) throw new BadRequestException('El pedido no tiene teléfono del cliente');

            const dropLat = Number(ship.coordinates?.lat);
            const dropLng = Number(ship.coordinates?.lng);
            const items = (sale.items || []).slice(0, 8).map((item) => ({
                type: 'STANDARD',
                description: String(item.sellingProduct?.name || 'Pedido').slice(0, 80),
                quantity: Math.max(1, Number(item.quantity) || 1),
                value: Math.max(1, Math.round(Number(item.priceUnit) * Number(item.quantity || 1))),
                volume: 1,
                weight: 1,
            }));
            if (!items.length) items.push({ type: 'STANDARD', description: 'Pedido', quantity: 1, value: 1000, volume: 1, weight: 1 });

            const rawApt = String(ship.apartment || '').trim();
            const aptText = rawApt
                ? (/^(depto|dpto|dept|of\.?|oficina|piso|torre)\b/i.test(rawApt) ? rawApt : `Depto ${rawApt}`)
                : '';
            const extraInstructions = String(ship.deliveryInstructions || '').trim();
            const dropInstructions = [aptText, extraInstructions].filter(Boolean).join(' · ');

            const customerEmail = String(ship.contact?.email || '').trim();
            const shippingBody = {
                referenceId: String(sale.code || sale.id),
                isTest: false,
                deliveryTime: new Date(Date.now() + 25 * 60 * 1000).toISOString(),
                ...(customerEmail ? { notificationMail: customerEmail } : {}),
                items,
                waypoints: [
                    // Primero el local. La moto retira ahí y después va al domicilio.
                    {
                        type: 'PICK_UP',
                        addressStreet: 'General Cruz 92',
                        city: 'Concepción',
                        latitude: LOCATION.lat,
                        longitude: LOCATION.lng,
                        phone: this.pickupPhone,
                        name: 'Lo Más Rico',
                        instructions: `Pedido ${sale.code || ''}`.trim(),
                    },
                    {
                        type: 'DROP_OFF',
                        addressStreet: address.slice(0, 140),
                        ...(aptText ? { addressAdditional: aptText.slice(0, 100) } : {}),
                        city: 'Concepción',
                        ...(Number.isFinite(dropLat) && Number.isFinite(dropLng) ? { latitude: dropLat, longitude: dropLng } : {}),
                        phone,
                        name: String(ship.contact?.name || 'Cliente').slice(0, 60),
                        ...(dropInstructions ? { instructions: dropInstructions.slice(0, 200) } : {}),
                    },
                ],
            };
            const estimate = await this.pya('/v3/shippings/estimates', shippingBody);
            const offers = Array.isArray(estimate.deliveryOffers) ? estimate.deliveryOffers : [];
            const offer = offers.find((row: any) => /express/i.test(String(row.deliveryMode || ''))) || offers[0];
            const deliveryOfferId = offer?.deliveryOfferId;
            if (!deliveryOfferId) {
                throw new BadRequestException(estimate.message || 'PedidosYa no tiene un repartidor disponible para esa dirección');
            }

            const confirmed = await this.pya('/v3/shippings', { ...shippingBody, deliveryOfferId });
            const shippingId = confirmed.shippingId || confirmed.id;
            if (!shippingId) throw new BadRequestException(confirmed.message || 'PedidosYa no confirmó el envío');
            const record: Record<string, any> = {
                requestedAt: new Date().toISOString(),
                estimateId: estimate.estimateId || null,
                deliveryOfferId,
                shippingId: String(shippingId),
                confirmationCode: confirmed.confirmationCode ? String(confirmed.confirmationCode) : null,
                status: confirmed.status || 'CONFIRMED',
                price: Number(confirmed.pricing?.total ?? offer?.pricing?.total ?? 0) || null,
                shareLink: confirmed.shareLocationUrl || confirmed.route?.shareUrl || confirmed.shareUrl || null,
                mode: offer?.deliveryMode || 'EXPRESS',
            };
            await this.prisma.sale.update({
                where: { id: sale.id },
                data: { shippingData: { ...ship, pedidosYa: record } as any },
            });
            this.logger.log(`[SHIPPING] Rider PedidosYa pedido para ${sale.code}: ${record.shippingId} (cod ${record.confirmationCode || '-'})`);

            // Enviar correo al cliente con link de seguimiento en vivo (no bloqueante)
            if (customerEmail && record.shareLink && this.brevo?.isConfigured()) {
                const customerName = String(ship.contact?.name || '').trim() || undefined;
                void this.brevo
                    .sendTransactional(
                        customerEmail,
                        customerName || customerEmail,
                        `Seguimiento en vivo de tu pedido ${sale.code}`,
                        orderOnTheWayHtml(sale, customerName, {
                            shareLink: record.shareLink,
                            confirmationCode: record.confirmationCode,
                        }),
                    )
                    .then(() =>
                        this.prisma.sale.update({
                            where: { id: sale.id },
                            data: {
                                shippingData: {
                                    ...ship,
                                    pedidosYa: { ...record, trackingEmailSentAt: new Date().toISOString() },
                                } as any,
                            },
                        }),
                    )
                    .catch((e: any) => this.logger.warn(`[SHIPPING] No se pudo enviar correo de seguimiento: ${e?.message}`));
            }

            return { ok: true, already: false, ...record };
        } finally {
            this.riderLocks.delete(saleId);
        }
    }

    private async pya(path: string, body: unknown) {
        const res = await fetch(`https://courier-api.pedidosya.com${path}`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${this.PEDIDOSYA_TOKEN}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify(body),
        });
        const text = await res.text();
        let json: any = {};
        try { json = text ? JSON.parse(text) : {}; } catch { json = { message: text.slice(0, 180) }; }
        if (!res.ok) {
            const message = json.message || json.code || `PedidosYa respondió ${res.status}`;
            this.logger.error(`[SHIPPING] ${path} ${res.status} ${message}`);
            throw new BadRequestException(String(message));
        }
        return json;
    }

    async confirmDelivery(estimateId: string) {
        if (estimateId.startsWith('internal-') || estimateId.startsWith('mock-') || estimateId.startsWith('zone-') || estimateId.startsWith('band-')) {
            this.logger.log(`[SHIPPING] Confirmando despacho Local/Zona: ${estimateId}`);
            return { success: true, trackingId: `TRACK-MOCK-${Date.now()}` };
        }

        if (this.PEDIDOSYA_TOKEN) {
            const response = await fetch(`${this.PEDIDOSYA_API_URL}/confirm`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.PEDIDOSYA_TOKEN}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    estimateId,
                    notificationUrl: null,
                    preparationTime: this.PREPARATION_TIME_MINS,
                }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error('Failed to confirm delivery');
            return { success: true, trackingId: data.trackingId };
        }

        this.logger.warn(`[SHIPPING] No PEDIDOSYA_TOKEN configured. Cannot confirm delivery for ${estimateId}`);
        return { success: false, trackingId: null, reason: 'No delivery provider configured' };
    }
}

function toPyPhone(raw: unknown) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('56')) digits = digits.slice(2);
    if (digits.length === 8) digits = `9${digits}`;
    if (digits.length !== 9) return '';
    return `+56${digits}`;
}
