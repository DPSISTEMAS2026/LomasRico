import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
    channelLabel,
    escapeHtml,
    formatChileDateTime,
    formatChileTime,
    formatClp,
    getChileDayBounds,
    paymentMethodLabel,
} from './telegram-time';

interface LivePedidosYaInfo {
    shippingId: string;
    status: string;
    shareLink: string | null;
    confirmationCode: string | null;
    pin: string | null;
    riderName: string | null;
    riderPhone: string | null;
    riderVehicle: string | null;
    price: number | null;
    liveFetched: boolean;
}

const PY_STATUS_LABELS: Record<string, string> = {
    PREORDER: 'Pre-orden',
    CONFIRMED: 'Confirmado (buscando repartidor)',
    IN_PROGRESS: 'Repartidor asignado',
    NEAR_PICKUP: 'Repartidor llegando al local',
    PICKED_UP: 'Retirado — en camino al cliente',
    NEAR_DROPOFF: 'Repartidor llegando al cliente',
    COMPLETED: 'Entregado',
    CANCELLED: 'Cancelado',
    EXPIRED: 'Expirado',
    RETURNED: 'Devuelto al local',
    RETURNING: 'Volviendo al local',
};

const KITCHEN_STATUS_LABELS: Record<string, string> = {
    WAITING: '🕒 En cola de cocina',
    PREPARING: '🍳 Preparando en cocina',
    READY: '✅ Listo en cocina',
    DELIVERED: '📦 Despachado desde cocina',
};

const DRIVER_STATUS_LABELS: Record<string, string> = {
    QUEUED: '⏳ Esperando repartidor',
    PICKED: '✋ Tomado por repartidor',
    OUT: '🛵 En camino al cliente',
    DONE: '✅ Entregado',
};

const FULFILLMENT_LABELS: Record<string, string> = {
    DELIVERY: '🛵 Delivery',
    TAKEAWAY: '🥡 Retiro en local',
    DINE_IN: '🍽 Salón',
};

function asObj(raw: unknown): Record<string, any> {
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, any>) : {};
}

function normalizeSearch(s: string): string {
    return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

@Injectable()
export class TelegramOrdersService {
    private readonly logger = new Logger('TelegramOrders');

    constructor(private readonly prisma: PrismaService) {}

    private async fetchLivePedidosYa(saved: Record<string, any>): Promise<LivePedidosYaInfo> {
        const shippingId = String(saved.shippingId || '');
        const base: LivePedidosYaInfo = {
            shippingId,
            status: String(saved.status || 'CONFIRMED').toUpperCase(),
            shareLink: saved.shareLink || null,
            confirmationCode: saved.confirmationCode || null,
            pin: saved.pin ? String(saved.pin) : null,
            riderName: saved.riderName ? String(saved.riderName) : null,
            riderPhone: null,
            riderVehicle: null,
            price: Number(saved.price || 0) || null,
            liveFetched: false,
        };

        const token = (process.env.PEDIDOSYA_TOKEN || '').trim();
        if (!token || !shippingId) return base;

        try {
            const res = await fetch(`https://courier-api.pedidosya.com/v3/shippings/${encodeURIComponent(shippingId)}`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/json',
                },
                signal: AbortSignal.timeout(6_000),
            });
            if (!res.ok) return base;
            const json = (await res.json().catch(() => null)) as any;
            if (!json || typeof json !== 'object') return base;

            const rider = json.driver || json.courier || json.rider || json.delivery?.driver || null;
            const riderName =
                (typeof rider?.name === 'string' && rider.name.trim()) ||
                [rider?.firstName, rider?.lastName].filter(Boolean).join(' ').trim() ||
                null;
            const riderPhone =
                String(rider?.phone || rider?.phoneNumber || rider?.mobile || '').trim() || null;
            const riderVehicle =
                [rider?.vehicleType || rider?.vehicle, rider?.licensePlate || rider?.plate]
                    .filter(Boolean)
                    .join(' · ')
                    .trim() || null;

            const dropWaypoint = Array.isArray(json.waypoints)
                ? json.waypoints.find((w: any) => String(w?.type || '').toUpperCase() === 'DROP_OFF')
                : null;
            const confirmationCode =
                String(
                    json.confirmationCode ||
                        json.proofOfDelivery?.confirmationCode ||
                        dropWaypoint?.confirmationCode ||
                        json.dropOffConfirmationCode ||
                        base.confirmationCode ||
                        '',
                ).trim() || null;

            return {
                shippingId,
                status: String(json.status || base.status).toUpperCase(),
                shareLink: json.shareLocationUrl || json.route?.shareUrl || json.shareUrl || base.shareLink,
                confirmationCode,
                pin: base.pin,
                riderName: riderName || base.riderName,
                riderPhone,
                riderVehicle,
                price: Number(json.pricing?.total ?? base.price ?? 0) || base.price,
                liveFetched: true,
            };
        } catch (err: any) {
            this.logger.warn(`No se pudo consultar PedidosYa ${shippingId}: ${err?.message || err}`);
            return base;
        }
    }

    private shortStatusBadge(sale: any): string {
        const ship = asObj(sale.shippingData);
        if (sale.status === 'CANCELLED') return '🚫 Anulado';
        if (sale.paymentStatus !== 'APPROVED') return '⏳ Sin pagar';

        if (sale.fulfillmentType === 'DELIVERY') {
            if (ship.pedidosYa?.shippingId) {
                const st = String(ship.pedidosYa.status || 'CONFIRMED').toUpperCase();
                if (st === 'COMPLETED') return '✅ Entregado (PY)';
                if (st === 'CANCELLED') return '⚠️ PY cancelado';
                if (st === 'PICKED_UP' || st === 'NEAR_DROPOFF') return '🛵 En camino (PY)';
                return `🛵 PedidosYa (${st})`;
            }
            const dst = String(ship.delivery?.status || '').toUpperCase();
            if (dst === 'DONE') return '✅ Entregado';
            if (dst === 'OUT') return `🛵 En camino (${ship.delivery?.driverName || 'Repartidor'})`;
            if (dst === 'PICKED') return `✋ Tomado (${ship.delivery?.driverName || 'Repartidor'})`;
        }

        if (sale.status === 'COMPLETED') return '✅ Entregado';
        if (ship.scheduledFor || ship.scheduledLabel) return `🗓️ Programado`;

        const kst = sale.kitchenTickets?.[0]?.status;
        if (kst === 'READY') return '✅ Listo';
        if (kst === 'PREPARING') return '🍳 Preparando';
        if (kst === 'WAITING') return '🕒 En cocina';
        if (kst === 'DELIVERED') return '📦 Despachado';
        return '✅ Confirmado';
    }

    private customerLabel(sale: any): string {
        const ship = asObj(sale.shippingData);
        const name = String(ship.contact?.name || sale.user?.name || '').trim();
        if (name && name !== 'Cliente WhatsApp') return name;
        if (sale.table?.name || sale.table?.number) return sale.table.name || `Mesa ${sale.table.number}`;
        return 'Cliente';
    }

    private saleInclude() {
        return {
            user: { select: { name: true, phone: true } },
            table: { select: { number: true, name: true } },
            items: {
                select: {
                    quantity: true,
                    priceUnit: true,
                    sellingProduct: { select: { name: true } },
                },
            },
            kitchenTickets: {
                select: { id: true, status: true, label: true, createdAt: true, endTime: true },
                orderBy: { createdAt: 'desc' as const },
                take: 2,
            },
        };
    }

    /**
     * Ficha completa de un pedido por ID (incluye consulta en vivo a PedidosYa si aplica).
     */
    async buildOrderDetailView(saleId: string): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const sale = await (this.prisma as any).sale.findUnique({
            where: { id: saleId },
            include: this.saleInclude(),
        });

        if (!sale) {
            return { text: `🔎 No encontré ese pedido.` };
        }

        const ship = asObj(sale.shippingData);
        const contact = asObj(ship.contact);
        const customerName = this.customerLabel(sale);
        const customerPhone = String(contact.phone || sale.user?.phone || '').trim();
        const code = sale.code ? `#${escapeHtml(sale.code)}` : `#${escapeHtml(sale.id.slice(0, 6))}`;

        // 1. Estado confirmación / pago
        let confirmLine = '⏳ Pendiente de pago (no confirmado)';
        if (sale.status === 'CANCELLED') {
            confirmLine = '🚫 <b>ANULADO</b>';
        } else if (sale.paymentStatus === 'APPROVED') {
            confirmLine = `✅ <b>Confirmado / Pagado</b> (${paymentMethodLabel(sale.paymentMethod)})`;
        } else if (sale.paymentStatus === 'REJECTED') {
            confirmLine = '❌ Pago rechazado';
        } else if (sale.paymentStatus === 'EXPIRED') {
            confirmLine = '⌛ Pago expirado';
        }

        const lines: string[] = [
            `🧾 <b>PEDIDO ${code}</b> · ${channelLabel(sale.channel)}`,
            `${FULFILLMENT_LABELS[sale.fulfillmentType] || sale.fulfillmentType} · <b>${formatClp(sale.total)}</b>`,
            `🕒 Creado: ${formatChileDateTime(sale.createdAt)}`,
            `💳 Estado: ${confirmLine}`,
        ];

        // 2. Programado
        const schedLabel = String(ship.scheduledLabel || '').trim();
        const schedIso = String(ship.scheduledFor || '').trim();
        if (schedLabel || schedIso) {
            const when = schedLabel || formatChileDateTime(schedIso);
            lines.push(`🗓️ <b>PROGRAMADO:</b> ${escapeHtml(when)}`);
        }

        // 3. Cliente y dirección
        lines.push('', `👤 <b>Cliente:</b> ${escapeHtml(customerName)}${customerPhone ? ` · <code>${escapeHtml(customerPhone)}</code>` : ''}`);
        if (ship.address) {
            const apt = ship.apartment ? ` (${escapeHtml(ship.apartment)})` : '';
            lines.push(`📍 ${escapeHtml(ship.address)}${apt}`);
            if (ship.deliveryInstructions) {
                lines.push(`💬 <i>${escapeHtml(ship.deliveryInstructions)}</i>`);
            }
        }

        // 4. Productos
        if (sale.items?.length) {
            lines.push('', `🍣 <b>Detalle:</b>`);
            for (const it of sale.items.slice(0, 8)) {
                lines.push(`• ${it.quantity}x ${escapeHtml(it.sellingProduct?.name || 'Producto')}`);
            }
            if (sale.items.length > 8) {
                lines.push(`<i>...y ${sale.items.length - 8} ítems más</i>`);
            }
        }

        // 5. Cocina
        const latestTicket = sale.kitchenTickets?.[0];
        lines.push('');
        if (latestTicket) {
            const kLabel = KITCHEN_STATUS_LABELS[latestTicket.status] || latestTicket.status;
            lines.push(`👨‍🍳 <b>Cocina:</b> ${kLabel}`);
        } else if (sale.paymentStatus === 'APPROVED' && sale.status !== 'CANCELLED') {
            lines.push(`👨‍🍳 <b>Cocina:</b> ⚠️ Sin ticket de cocina`);
        }

        // 6. Reparto / Repartidor
        if (sale.fulfillmentType === 'DELIVERY') {
            if (ship.pedidosYa?.shippingId) {
                const py = await this.fetchLivePedidosYa(ship.pedidosYa);
                const stText = PY_STATUS_LABELS[py.status] || py.status;
                lines.push(
                    '',
                    `🛵 <b>Reparto: PedidosYa Envíos</b>${py.liveFetched ? ' (en vivo)' : ''}`,
                    `• Estado: <b>${escapeHtml(stText)}</b>`,
                    `• ID envío: <code>${escapeHtml(py.shippingId)}</code>`,
                );
                if (py.riderName) {
                    lines.push(`• Repartidor: <b>${escapeHtml(py.riderName)}</b>${py.riderPhone ? ` · <code>${escapeHtml(py.riderPhone)}</code>` : ''}`);
                } else if (py.status !== 'COMPLETED' && py.status !== 'CANCELLED') {
                    lines.push(`• Repartidor: <i>Aún sin datos asignados por PedidosYa</i>`);
                }
                if (py.riderVehicle) {
                    lines.push(`• Vehículo: ${escapeHtml(py.riderVehicle)}`);
                }
                if (py.pin) {
                    lines.push(`• 🔐 <b>PIN entrega (4 dígitos):</b> <code>${escapeHtml(py.pin)}</code>`);
                }
                if (py.confirmationCode) {
                    lines.push(`• 🆔 Código PedidosYa (soporte): <code>${escapeHtml(py.confirmationCode)}</code>`);
                }
                if (py.shareLink) {
                    lines.push(`• Seguimiento: <a href="${escapeHtml(py.shareLink)}">Ver mapa en vivo</a>`);
                }
            } else {
                const del = asObj(ship.delivery);
                const dst = String(del.status || 'QUEUED').toUpperCase();
                const dLabel = DRIVER_STATUS_LABELS[dst] || dst;
                lines.push('', `🛵 <b>Reparto propio:</b> ${dLabel}`);
                if (del.driverName) {
                    lines.push(`• Repartidor: <b>${escapeHtml(del.driverName)}</b>`);
                }
                const times: string[] = [];
                if (del.pickedAt) times.push(`Tomado ${formatChileTime(del.pickedAt)}`);
                if (del.outAt) times.push(`Salió ${formatChileTime(del.outAt)}`);
                if (del.doneAt) times.push(`Entregado ${formatChileTime(del.doneAt)}`);
                if (times.length) {
                    lines.push(`• Tiempos: ${times.join(' · ')}`);
                }
            }
        } else if (sale.status === 'COMPLETED') {
            lines.push(`✅ <b>Entrega:</b> Completado`);
        }

        const keyboard = [
            [
                { text: '🔄 Actualizar estado', callback_data: `ord:view:${sale.id}` },
                { text: '📋 Ver pedidos hoy', callback_data: 'ord:list' },
            ],
        ];

        return {
            text: lines.join('\n'),
            replyMarkup: { inline_keyboard: keyboard },
        };
    }

    /**
     * Busca pedido(s) por código (#2285), nombre de cliente o teléfono.
     */
    async searchOrderView(rawQuery: string): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const q = rawQuery.trim();
        if (!q) {
            return {
                text:
                    `🔎 Escribe el código, nombre o teléfono del pedido.\n\n` +
                    `Ejemplos:\n` +
                    `• <code>/pedido 2285</code>\n` +
                    `• <code>/pedido maria</code>\n` +
                    `• <code>/pedido 987654321</code>\n\n` +
                    `O usa /pedidos para ver los de hoy con botones.`,
            };
        }

        const cleanedCode = q.replace(/^#/, '').trim();

        // 1. Intento directo por código exacto o parcial
        const byCode = await (this.prisma as any).sale.findMany({
            where: {
                OR: [
                    { code: { equals: cleanedCode, mode: 'insensitive' } },
                    { code: { equals: `#${cleanedCode}`, mode: 'insensitive' } },
                    { code: { endsWith: cleanedCode, mode: 'insensitive' } },
                ],
            },
            include: this.saleInclude(),
            orderBy: { createdAt: 'desc' },
            take: 8,
        });

        // Si hay coincidencia exacta de código, abrimos directo la ficha completa
        const exact = byCode.find(
            (s: any) =>
                String(s.code || '').replace(/^#/, '').toLowerCase() === cleanedCode.toLowerCase(),
        );
        if (exact) {
            return this.buildOrderDetailView(exact.id);
        }

        // 2. Búsqueda amplia en los últimos 14 días (nombre, teléfono, dirección, nota o código parcial)
        const since = new Date(Date.now() - 14 * 24 * 3_600_000);
        const recent = await (this.prisma as any).sale.findMany({
            where: { createdAt: { gte: since } },
            include: this.saleInclude(),
            orderBy: { createdAt: 'desc' },
            take: 250,
        });

        const needle = normalizeSearch(cleanedCode);
        const digits = cleanedCode.replace(/\D/g, '');
        const matchedMap = new Map<string, any>();
        for (const s of byCode) matchedMap.set(s.id, s);

        for (const s of recent) {
            if (matchedMap.has(s.id)) continue;
            const ship = asObj(s.shippingData);
            const contact = asObj(ship.contact);
            const hay = normalizeSearch(
                [s.code, contact.name, s.user?.name, ship.address, s.note].filter(Boolean).join(' '),
            );
            const phoneHay = [contact.phone, s.user?.phone, s.note].join(' ').replace(/\D/g, '');

            if (hay.includes(needle) || (digits.length >= 6 && phoneHay.includes(digits))) {
                matchedMap.set(s.id, s);
            }
        }

        const matches = [...matchedMap.values()]
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .slice(0, 8);

        if (!matches.length) {
            return {
                text: `🔎 No encontré pedidos con "<b>${escapeHtml(q)}</b>" en los últimos 14 días.`,
            };
        }

        if (matches.length === 1) {
            return this.buildOrderDetailView(matches[0].id);
        }

        const lines = [`🔎 <b>RESULTADOS PARA "${escapeHtml(q)}" (${matches.length})</b>`, ''];
        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];

        for (const s of matches) {
            const c = s.code ? `#${escapeHtml(s.code)}` : s.id.slice(0, 6);
            const name = this.customerLabel(s);
            const badge = this.shortStatusBadge(s);
            lines.push(
                `• <b>${c}</b> · ${escapeHtml(name)} · ${formatClp(s.total)} · ${formatChileDateTime(s.createdAt)}\n  ${badge}`,
            );
            keyboard.push([
                {
                    text: `🔎 ${s.code ? `#${s.code}` : s.id.slice(0, 6)} · ${name.slice(0, 20)} (${formatClp(s.total)})`,
                    callback_data: `ord:view:${s.id}`,
                },
            ]);
        }

        return {
            text: lines.join('\n'),
            replyMarkup: { inline_keyboard: keyboard },
        };
    }

    /**
     * Lista rápida de pedidos de hoy (programados, en cocina, en reparto y últimos entregados).
     */
    async buildTodayOrdersView(): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const { start, end, dateKey } = getChileDayBounds(new Date());
        const sales = await (this.prisma as any).sale.findMany({
            where: {
                createdAt: { gte: start, lt: end },
                status: { not: 'CANCELLED' },
                paymentStatus: 'APPROVED',
            },
            include: this.saleInclude(),
            orderBy: { createdAt: 'desc' },
            take: 40,
        });

        if (!sales.length) {
            return {
                text: `📋 <b>PEDIDOS DE HOY (${dateKey})</b>\nAún no hay pedidos confirmados hoy.`,
                replyMarkup: { inline_keyboard: [[{ text: '🔄 Actualizar', callback_data: 'ord:list' }]] },
            };
        }

        const scheduled: any[] = [];
        const inDelivery: any[] = [];
        const inKitchen: any[] = [];
        const finished: any[] = [];

        for (const s of sales) {
            const ship = asObj(s.shippingData);
            const dst = String(ship.delivery?.status || '').toUpperCase();
            const hasPy = Boolean(ship.pedidosYa?.shippingId);
            const pySt = String(ship.pedidosYa?.status || '').toUpperCase();
            const isDone = hasPy
                ? pySt === 'COMPLETED' || pySt === 'CANCELLED'
                : s.status === 'COMPLETED' ||
                  dst === 'DONE' ||
                  (s.fulfillmentType !== 'DELIVERY' && s.kitchenTickets?.[0]?.status === 'DELIVERED');

            if (isDone) {
                finished.push(s);
            } else if (
                s.fulfillmentType === 'DELIVERY' &&
                (dst === 'PICKED' || dst === 'OUT' || hasPy)
            ) {
                inDelivery.push(s);
            } else if (ship.scheduledFor || ship.scheduledLabel) {
                scheduled.push(s);
            } else {
                inKitchen.push(s);
            }
        }

        const lines: string[] = [
            `📋 <b>PEDIDOS DE HOY (${dateKey})</b> — Total: <b>${sales.length}</b>`,
        ];

        const addSection = (title: string, list: any[], max: number) => {
            if (!list.length) return;
            lines.push('', `<b>${title} (${list.length}):</b>`);
            for (const s of list.slice(0, max)) {
                const ship = asObj(s.shippingData);
                const c = s.code ? `#${escapeHtml(s.code)}` : s.id.slice(0, 6);
                const name = escapeHtml(this.customerLabel(s));
                const sched = ship.scheduledLabel ? ` · 🗓️ ${escapeHtml(ship.scheduledLabel)}` : '';
                lines.push(`• <b>${c}</b> ${name} (${formatClp(s.total)}) — ${this.shortStatusBadge(s)}${sched}`);
            }
        };

        addSection('🛵 En reparto ahora', inDelivery, 8);
        addSection('🗓️ Programados', scheduled, 8);
        addSection('🍳 En cocina / activos', inKitchen, 8);
        addSection('✅ Últimos entregados', finished, 5);

        // Botones para tocar cualquier pedido activo (o los más recientes) y ver su ficha completa
        const clickable = [...inDelivery, ...scheduled, ...inKitchen, ...finished].slice(0, 8);
        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
        for (let i = 0; i < clickable.length; i += 2) {
            const row = clickable.slice(i, i + 2).map((s) => {
                const code = s.code ? `#${s.code}` : s.id.slice(0, 5);
                const name = this.customerLabel(s).slice(0, 14);
                return {
                    text: `🔎 ${code} ${name}`,
                    callback_data: `ord:view:${s.id}`,
                };
            });
            keyboard.push(row);
        }
        keyboard.push([
            { text: '🛵 Solo reparto', callback_data: 'ord:rep' },
            { text: '🔄 Actualizar', callback_data: 'ord:list' },
        ]);

        return {
            text: lines.join('\n'),
            replyMarkup: { inline_keyboard: keyboard },
        };
    }

    /**
     * Tablero de deliveries activos (reparto propio + PedidosYa Envíos).
     */
    async buildActiveDeliveriesView(): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const since = new Date(Date.now() - 18 * 3_600_000);
        const sales = await (this.prisma as any).sale.findMany({
            where: {
                fulfillmentType: 'DELIVERY',
                paymentStatus: 'APPROVED',
                status: { not: 'CANCELLED' },
                createdAt: { gte: since },
            },
            include: this.saleInclude(),
            orderBy: { createdAt: 'desc' },
            take: 30,
        });

        const active = sales.filter((s: any) => {
            const ship = asObj(s.shippingData);
            const dst = String(ship.delivery?.status || '').toUpperCase();
            const pySt = String(ship.pedidosYa?.status || '').toUpperCase();
            if (dst === 'DONE' || pySt === 'COMPLETED') return false;
            if (s.status === 'COMPLETED' && !ship.pedidosYa?.shippingId) return false;
            return true;
        });

        if (!active.length) {
            return {
                text: `🛵 <b>REPARTO EN VIVO</b>\nNo hay deliveries pendientes ni en camino ahora mismo.`,
                replyMarkup: {
                    inline_keyboard: [
                        [
                            { text: '📋 Pedidos de hoy', callback_data: 'ord:list' },
                            { text: '🔄 Actualizar', callback_data: 'ord:rep' },
                        ],
                    ],
                },
            };
        }

        const lines: string[] = [`🛵 <b>REPARTO EN VIVO (${active.length})</b>`, ''];
        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];

        for (const s of active.slice(0, 10)) {
            const ship = asObj(s.shippingData);
            const c = s.code ? `#${escapeHtml(s.code)}` : s.id.slice(0, 6);
            const name = escapeHtml(this.customerLabel(s));
            const addr = escapeHtml(String(ship.address || '').slice(0, 42));

            let riderLine = this.shortStatusBadge(s);
            if (ship.pedidosYa?.shippingId) {
                const py = await this.fetchLivePedidosYa(ship.pedidosYa);
                const stText = PY_STATUS_LABELS[py.status] || py.status;
                const who = py.riderName ? ` · <b>${escapeHtml(py.riderName)}</b>` : '';
                const pinNote = py.pin ? ` · 🔐 PIN: <b><code>${escapeHtml(py.pin)}</code></b>` : '';
                const codeNote = py.confirmationCode ? ` · Cód: <code>${escapeHtml(py.confirmationCode)}</code>` : '';
                riderLine = `PedidosYa: ${escapeHtml(stText)}${who}${pinNote}${codeNote}`;
            } else if (ship.delivery?.driverName) {
                const dst = DRIVER_STATUS_LABELS[String(ship.delivery.status || '').toUpperCase()] || '';
                riderLine = `${dst} · <b>${escapeHtml(ship.delivery.driverName)}</b>`;
            }

            lines.push(
                `• <b>${c}</b> · ${name} (${formatClp(s.total)})`,
                `  📍 ${addr || 'Sin dirección'}`,
                `  ${riderLine}`,
                '',
            );

            keyboard.push([
                {
                    text: `🔎 Ver ${s.code ? `#${s.code}` : s.id.slice(0, 5)} · ${this.customerLabel(s).slice(0, 18)}`,
                    callback_data: `ord:view:${s.id}`,
                },
            ]);
        }

        keyboard.push([{ text: '🔄 Actualizar reparto', callback_data: 'ord:rep' }]);

        return {
            text: lines.join('\n').trim(),
            replyMarkup: { inline_keyboard: keyboard },
        };
    }
}
