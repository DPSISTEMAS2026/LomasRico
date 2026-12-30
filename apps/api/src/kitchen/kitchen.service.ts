import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Approver, AuditService } from '../audit/audit.service';
import { ShippingService } from '../shipping/shipping.service';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service';

export type VoidApproval = { actorId?: string; approver: Approver; reason: string };

// USAMOS CONSTANTES PARA ESTADOS PARA EVITAR ERRORES DE REGENERACION
const TicketStatus = {
    WAITING: 'WAITING',
    PREPARING: 'PREPARING',
    READY: 'READY',
    DELIVERED: 'DELIVERED'
};

const OrderStatus = {
    PENDING: 'PENDING',
    CONFIRMED: 'CONFIRMED',
    PREPARING: 'PREPARING',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED'
};

function packSaleTitle(productName: string, quantity: number, raw: any) {
    let mods: any = {};
    try {
        mods = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
    } catch {
        mods = {};
    }
    for (const group of mods.dynamicSelections || []) {
        if (!group?.priceIsFinal) continue;
        const option = String(group.selectedOptions?.[0]?.name || '').trim();
        if (!option) continue;
        const product = String(productName || '').trim();
        const head = product && !option.toLowerCase().includes(product.toLowerCase())
            ? `${option} ${product}`
            : (option || product);
        const qty = Math.max(1, Number(quantity) || 1);
        return qty > 1 ? `${head} × ${qty}` : head;
    }
    return null;
}

@Injectable()
export class KitchenService {
    constructor(
        private prisma: PrismaService,
        private audit: AuditService,
        private shipping: ShippingService,
        @Optional() private telegram?: TelegramNotifierService,
    ) { }

    /**
     * Versión de cocina basada en DB (sirve con varias instancias de API).
     * Cambia cuando entra, avanza de estado, se entrega o se anula un ticket activo.
     */
    async getLiveVersion(): Promise<string> {
        const active: { id: string; status: string }[] = await (this.prisma as any).kitchenTicket.findMany({
            where: {
                status: { notIn: [TicketStatus.DELIVERED] },
                sale: { status: { not: OrderStatus.CANCELLED } },
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, status: true },
        });
        if (!active.length) return '0';
        return `${active.length}:${active.map((t) => `${t.id.slice(0, 6)}.${t.status[0]}`).join(',')}`;
    }

    /**
     * Retorna tickets activos: WAITING + PREPARING + READY
     * Solo excluye DELIVERED (ya fue entregado al repartidor/cliente)
     */
    async findAllActive() {
        const t0 = Date.now();
        return (this.prisma as any).kitchenTicket.findMany({
            where: {
                status: {
                    notIn: [TicketStatus.DELIVERED],
                },
                sale: { status: { not: OrderStatus.CANCELLED } },
            },
            orderBy: {
                createdAt: 'asc',
            },
            include: {
                sale: {
                    select: {
                        id: true,
                        code: true,
                        channel: true,
                        fulfillmentType: true,
                        status: true,
                        note: true,
                        shippingData: true,
                        table: { select: { id: true, number: true } },
                        guest: { select: { id: true, name: true } },
                        externalOrder: { select: { id: true, platform: true } },
                        items: {
                            select: {
                                id: true,
                                quantity: true,
                                modifiers: true,
                                sellingProduct: { select: { id: true, name: true } },
                                productVariant: { select: { id: true, name: true } },
                            },
                        },
                    },
                },
            },
        }).then((tickets: any[]) => {
            const mapped = tickets.map((ticket) => this.withTicketItems(ticket));
            return mapped;
        });
    }

    async findHistory(q?: string) {
        const since = new Date(Date.now() - 48 * 60 * 60 * 1000);
        const query = (q || '').trim();
        const tableNumber = /^\d+$/.test(query) ? Number(query) : null;

        const tickets = await (this.prisma as any).kitchenTicket.findMany({
            where: {
                status: TicketStatus.DELIVERED,
                createdAt: { gte: since },
                ...(query ? {
                    OR: [
                        { sale: { code: { contains: query, mode: 'insensitive' } } },
                        { sale: { guest: { name: { contains: query, mode: 'insensitive' } } } },
                        { sale: { note: { contains: query, mode: 'insensitive' } } },
                        ...(tableNumber != null ? [{ sale: { table: { number: tableNumber } } }] : []),
                    ],
                } : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: 80,
            include: {
                sale: {
                    select: {
                        id: true,
                        code: true,
                        channel: true,
                        fulfillmentType: true,
                        status: true,
                        total: true,
                        note: true,
                        shippingData: true,
                        table: { select: { id: true, number: true } },
                        guest: { select: { id: true, name: true } },
                        externalOrder: { select: { id: true, platform: true } },
                        items: {
                            select: {
                                id: true,
                                quantity: true,
                                priceUnit: true,
                                modifiers: true,
                                sellingProduct: { select: { id: true, name: true } },
                                productVariant: { select: { id: true, name: true } },
                            },
                        },
                    },
                },
            },
        });

        return tickets.map((ticket: any) => this.withTicketItems(ticket));
    }

    private kitchenLabel(ticket: any) {
        if (ticket.label) return ticket.label;
        const sale = ticket.sale;
        if (sale?.shippingData?.scheduledFor) return 'PROGRAMADO';
        if (sale?.table?.number) {
            return sale.guest?.name
                ? `MESA ${sale.table.number} · ${sale.guest.name}`
                : `MESA ${sale.table.number}`;
        }
        if (sale?.fulfillmentType === 'TAKEAWAY') return 'RETIRO';
        if (sale?.channel === 'WEB') return 'WEB';
        if (sale?.channel === 'UBER_EATS') return 'UBER';
        if (sale?.channel === 'PEDIDOS_YA') return 'PEDIDOS YA';
        return sale?.channel || 'POS';
    }

    private withTicketItems(ticket: any) {
        if (!ticket?.sale) return ticket;
        const ids: string[] = ticket.itemIds || [];
        const items = ids.length
            ? ticket.sale.items.filter((item: any) => ids.includes(item.id))
            : ticket.sale.items;
        const { shippingData, ...sale } = ticket.sale;
        const contact = shippingData?.contact;
        const customer = contact?.name || contact?.phone
            ? { name: String(contact.name || ''), phone: String(contact.phone || '') }
            : null;
        const pedidosYa = shippingData?.pedidosYa;
        const courier = pedidosYa?.shippingId
            ? { requested: true, status: pedidosYa.status || null }
            : null;
        const scheduledFor = shippingData?.scheduledFor ? String(shippingData.scheduledFor) : null;
        const scheduledLabel = shippingData?.scheduledLabel ? String(shippingData.scheduledLabel) : null;
        return {
            ...ticket,
            label: this.kitchenLabel(ticket),
            sale: { ...sale, items, customer, courier, scheduledFor, scheduledLabel },
        };
    }

    /** Pedidos web programados pagados que aún no ingresan a Entrantes, ordenados por horario más cercano. */
    async findScheduled() {
        const sales = await (this.prisma as any).sale.findMany({
            where: {
                channel: 'WEB',
                status: 'CONFIRMED',
                paymentStatus: 'APPROVED',
                kitchenTickets: { none: {} },
            },
            orderBy: { createdAt: 'asc' },
            include: {
                items: {
                    include: {
                        sellingProduct: { select: { id: true, name: true } },
                        productVariant: { select: { id: true, name: true } },
                        recipeSnapshot: { select: { resolvedBoM: true } },
                    },
                },
            },
            take: 120,
        });

        const scheduledSales = sales
            .filter((s: any) => !!(s.shippingData as any)?.scheduledFor)
            .sort((a: any, b: any) => {
                const ta = new Date(String((a.shippingData as any).scheduledFor)).getTime() || 0;
                const tb = new Date(String((b.shippingData as any).scheduledFor)).getTime() || 0;
                return ta - tb;
            });

        // Cruzar BOM congelado contra stock actual para avisar faltantes de material con anticipación
        const allInvIds = new Set<string>();
        const reqBySale = new Map<string, Map<string, { qty: number; name: string; unit: string }>>();
        for (const s of scheduledSales) {
            const saleReq = new Map<string, { qty: number; name: string; unit: string }>();
            for (const item of s.items || []) {
                const bom = item.recipeSnapshot?.resolvedBoM;
                if (!Array.isArray(bom)) continue;
                for (const b of bom) {
                    const invId = b?.inventoryItemId;
                    const qty = (Number(b?.quantity) || 0) * Math.max(1, Number(item.quantity) || 1);
                    if (!invId || !(qty > 0)) continue;
                    allInvIds.add(invId);
                    const prev = saleReq.get(invId);
                    saleReq.set(invId, {
                        qty: (prev?.qty || 0) + qty,
                        name: String(b?.name || prev?.name || 'Insumo'),
                        unit: String(b?.unit || prev?.unit || ''),
                    });
                }
            }
            reqBySale.set(s.id, saleReq);
        }

        const invMap = new Map<string, { name: string; currentStock: number; unit: string }>();
        if (allInvIds.size > 0) {
            const invRows = await (this.prisma as any).inventoryItem.findMany({
                where: { id: { in: [...allInvIds] } },
                select: { id: true, name: true, currentStock: true, unit: true },
            });
            for (const row of invRows) {
                invMap.set(row.id, {
                    name: row.name,
                    currentStock: Number(row.currentStock) || 0,
                    unit: String(row.unit || ''),
                });
            }
        }

        return scheduledSales.map((s: any) => {
            const ship = (s.shippingData || {}) as Record<string, any>;
            const contact = ship.contact || null;
            const saleReq = reqBySale.get(s.id) || new Map();
            const materialWarnings: { name: string; required: number; available: number; unit: string }[] = [];
            for (const [invId, req] of saleReq.entries()) {
                const inv = invMap.get(invId);
                if (!inv) continue;
                let requiredInInvUnit = req.qty;
                const reqUnit = req.unit.toUpperCase();
                const invUnit = inv.unit.toUpperCase();
                if ((reqUnit === 'G' || reqUnit === 'ML') && (invUnit === 'KG' || invUnit === 'LT')) {
                    requiredInInvUnit = req.qty / 1000;
                }
                if (inv.currentStock < requiredInInvUnit) {
                    materialWarnings.push({
                        name: inv.name,
                        required: Number(requiredInInvUnit.toFixed(3)),
                        available: Number(inv.currentStock.toFixed(3)),
                        unit: inv.unit,
                    });
                }
            }

            return {
                saleId: s.id,
                code: s.code,
                createdAt: s.createdAt,
                total: Number(s.total || 0),
                fulfillmentType: s.fulfillmentType,
                scheduledFor: String(ship.scheduledFor),
                scheduledLabel: String(ship.scheduledLabel || ''),
                address: ship.address ? String(ship.address) : null,
                apartment: ship.apartment ? String(ship.apartment) : null,
                deliveryInstructions: ship.deliveryInstructions ? String(ship.deliveryInstructions) : null,
                customer: contact?.name || contact?.phone
                    ? { name: String(contact.name || ''), phone: String(contact.phone || '') }
                    : null,
                note: s.note || null,
                items: (s.items || []).map((item: any) => ({
                    id: item.id,
                    quantity: item.quantity,
                    modifiers: item.modifiers,
                    sellingProduct: item.sellingProduct,
                    productVariant: item.productVariant,
                })),
                materialWarnings,
            };
        });
    }

    /** Permite pasar manualmente un pedido programado a Entrantes antes de la hora. */
    async releaseScheduled(saleId: string) {
        const sale = await (this.prisma as any).sale.findUnique({
            where: { id: saleId },
            select: { id: true, code: true, status: true, paymentStatus: true },
        });
        if (!sale) throw new NotFoundException('Pedido programado no encontrado');
        if (sale.status === 'CANCELLED') throw new BadRequestException('El pedido está anulado');
        if (sale.paymentStatus !== 'APPROVED') throw new BadRequestException('El pedido aún no está pagado');
        const ticket = await this.createTicket(sale.id);
        return { ok: true, ticketId: ticket.id, code: sale.code };
    }

    async requestPedidosYa(ticketId: string) {
        const ticket = await (this.prisma as any).kitchenTicket.findUnique({
            where: { id: ticketId },
            include: { sale: { select: { id: true, status: true, channel: true, fulfillmentType: true } } },
        });
        if (!ticket) throw new NotFoundException('Comanda no encontrada');
        if (!ticket.sale || ticket.sale.status === 'CANCELLED' || ticket.status === 'CANCELLED') {
            throw new BadRequestException('El pedido está anulado');
        }
        if (ticket.sale.channel !== 'WEB' || ticket.sale.fulfillmentType !== 'DELIVERY') {
            throw new BadRequestException('PedidosYa solo se pide en pedidos web con despacho');
        }
        if (ticket.status === 'DELIVERED') throw new BadRequestException('Este pedido ya salió de cocina');
        const rider = await this.shipping.requestRider(ticket.sale.id);
        await this.updateStatus(ticketId, TicketStatus.PREPARING);
        return rider;
    }

    async updateStatus(id: string, status: string, approval?: VoidApproval) {
        const allowed = [TicketStatus.WAITING, TicketStatus.PREPARING, TicketStatus.READY, TicketStatus.DELIVERED, 'CANCELLED'];
        if (!allowed.includes(status)) throw new BadRequestException(`Estado inválido: ${status}`);

        const ticket = await (this.prisma as any).kitchenTicket.findUnique({
            where: { id },
            include: { sale: true },
        });

        if (!ticket) {
            throw new NotFoundException(`KitchenTicket ${id} not found`);
        }

        if (status === 'CANCELLED') {
            if (!approval) throw new BadRequestException('Anular requiere autorización');
            return this.cancelTicket(ticket, approval);
        }

        if (ticket.sale?.status === OrderStatus.CANCELLED) throw new BadRequestException('Este pedido fue anulado');
        const rank: Record<string, number> = { WAITING: 0, PREPARING: 1, READY: 2, DELIVERED: 3 };
        if (rank[status] <= rank[ticket.status]) return ticket;

        const updateData: any = { status };
        const saleUpdateData: any = {};

        if (status === TicketStatus.PREPARING) {
            if (!ticket.startTime) updateData.startTime = new Date();
            saleUpdateData.status = OrderStatus.PREPARING;
        } else if (status === TicketStatus.READY) {
            if (!ticket.endTime) updateData.endTime = new Date();
        } else if (status === TicketStatus.DELIVERED) {
            if (!ticket.endTime) updateData.endTime = new Date();
            if (ticket.sale?.paymentStatus === 'APPROVED') {
                saleUpdateData.status = OrderStatus.COMPLETED;
            }
        }

        const ops: any[] = [(this.prisma as any).kitchenTicket.update({ where: { id }, data: updateData })];
        if (Object.keys(saleUpdateData).length > 0) {
            ops.push((this.prisma as any).sale.updateMany({
                where: { id: ticket.saleId, status: { notIn: [OrderStatus.CANCELLED, OrderStatus.COMPLETED] } },
                data: saleUpdateData,
            }));
        }
        const [updatedTicket] = await this.prisma.$transaction(ops);
        return updatedTicket;
    }

    /**
     * Una tanda de mesa sin pagar solo saca sus platos de la cuenta del comensal;
     * cualquier otro ticket anula la venta completa.
     */
    private async cancelTicket(ticket: any, approval: VoidApproval) {
        const sale = ticket.sale;
        if (sale?.status === OrderStatus.CANCELLED) throw new BadRequestException('El pedido ya está anulado');
        const batchIds: string[] = ticket.itemIds || [];
        const isOpenTableBatch = sale?.fulfillmentType === 'DINE_IN' && sale?.paymentStatus === 'PENDING' && batchIds.length > 0;

        let voidNotification: Parameters<TelegramNotifierService['notifyOrderVoid']>[0] | null = null;
        const result = await (this.prisma as any).$transaction(async (tx: any) => {
            const updatedTicket = await tx.kitchenTicket.update({
                where: { id: ticket.id },
                data: { status: TicketStatus.DELIVERED, endTime: new Date() },
            });

            const lines = await tx.saleItem.findMany({
                where: { saleId: sale.id, ...(isOpenTableBatch ? { id: { in: batchIds } } : {}) },
                select: { id: true, quantity: true, priceUnit: true, sellingProduct: { select: { name: true } } },
            });
            const detailItems = lines.map((i: any) => ({ name: i.sellingProduct?.name || 'Producto', quantity: i.quantity, priceUnit: Number(i.priceUnit) }));

            if (isOpenTableBatch) {
                const remaining = await tx.saleItem.count({ where: { saleId: sale.id, id: { notIn: batchIds } } });
                if (remaining > 0) {
                    const removed = lines.reduce((sum: number, i: any) => sum + Number(i.priceUnit) * i.quantity, 0);
                    await tx.recipeSnapshot.deleteMany({ where: { saleItemId: { in: batchIds } } });
                    await tx.saleItem.deleteMany({ where: { id: { in: batchIds }, saleId: sale.id } });
                    await tx.sale.update({
                        where: { id: sale.id },
                        data: { total: { decrement: removed } },
                    });
                    await this.audit.log({
                        action: 'BATCH_CANCEL',
                        actorId: approval.actorId,
                        approver: approval.approver,
                        saleId: sale.id,
                        saleCode: sale.code,
                        amount: removed,
                        reason: approval.reason,
                        details: { label: this.kitchenLabel(ticket), batchNumber: ticket.batchNumber ?? null, items: detailItems },
                    }, tx);
                    voidNotification = {
                        kind: 'BATCH_CANCEL',
                        saleCode: sale.code,
                        amount: removed,
                        reason: approval.reason,
                        approverName: approval.approver?.name || null,
                        paid: false,
                        items: detailItems,
                    };
                    return updatedTicket;
                }
            }

            await tx.sale.update({ where: { id: sale.id }, data: { status: OrderStatus.CANCELLED } });
            await this.audit.log({
                action: 'ORDER_CANCEL',
                actorId: approval.actorId,
                approver: approval.approver,
                saleId: sale.id,
                saleCode: sale.code,
                amount: Number(sale.total || 0),
                reason: approval.reason,
                details: {
                    label: this.kitchenLabel(ticket),
                    paid: sale.paymentStatus === 'APPROVED',
                    paymentMethod: sale.paymentMethod || null,
                    items: detailItems,
                },
            }, tx);
            voidNotification = {
                kind: 'ORDER_CANCEL',
                saleCode: sale.code,
                amount: Number(sale.total || 0),
                reason: approval.reason,
                approverName: approval.approver?.name || null,
                paid: sale.paymentStatus === 'APPROVED',
                paymentMethod: sale.paymentMethod || null,
                items: detailItems,
            };

            const alreadyReverted = await tx.stockMovement.count({
                where: { referenceId: sale.id, reason: 'CANCELLATION' },
            });
            if (!alreadyReverted) {
                const consumed = await tx.stockMovement.findMany({
                    where: { referenceId: sale.id, reason: 'SALE' },
                    select: { inventoryItemId: true, quantity: true },
                });
                const byItem = new Map<string, number>();
                for (const m of consumed) byItem.set(m.inventoryItemId, (byItem.get(m.inventoryItemId) || 0) - Number(m.quantity));
                for (const [inventoryItemId, qty] of byItem) {
                    if (qty <= 0) continue;
                    await tx.inventoryItem.update({
                        where: { id: inventoryItemId },
                        data: {
                            currentStock: { increment: qty },
                            movements: { create: { quantity: qty, reason: 'CANCELLATION', referenceId: sale.id } },
                        },
                    });
                }
            }

            await tx.cashTransaction.updateMany({
                where: { relatedSaleId: sale.id, type: 'SALE_INCOME' },
                data: { type: 'CANCELLED_SALE', description: `[CANCELADA] Venta ${sale.code || ''}` },
            });

            // Revertir puntos canjeados/ganados si la venta pagada tenía movimientos de Club Puntos
            const saleShipping = (sale.shippingData && typeof sale.shippingData === 'object')
                ? (sale.shippingData as Record<string, any>)
                : null;
            const loyalty = saleShipping?.loyalty;
            if (sale.paymentStatus === 'APPROVED' && sale.userId && loyalty && !loyalty.reversedAt) {
                const customer = await tx.user.findUnique({
                    where: { id: sale.userId },
                    select: { role: true, loyaltyPoints: true, pointsUsed: true, pointsEarned: true, historicalOrders: true, historicalSpent: true },
                });
                if (customer?.role === 'CUSTOMER') {
                    const redeem = Math.max(0, Math.floor(Number(loyalty.redeem) || 0));
                    const earn = Math.max(0, Math.floor(Number(loyalty.earn) || 0));
                    const spent = Math.max(0, Number(loyalty.spent) || 0);
                    const balanceBefore = Math.max(0, Number(customer.loyaltyPoints) || 0);
                    const balanceAfter = Math.max(0, balanceBefore + redeem - earn);
                    await tx.user.update({
                        where: { id: sale.userId },
                        data: {
                            loyaltyPoints: balanceAfter,
                            pointsUsed: Math.max(0, Number(customer.pointsUsed || 0) - redeem),
                            pointsEarned: Math.max(0, Number(customer.pointsEarned || 0) - earn),
                            historicalOrders: Math.max(0, Number(customer.historicalOrders || 0) - 1),
                            historicalSpent: Math.max(0, Number(customer.historicalSpent || 0) - spent),
                        },
                    });
                    await tx.sale.update({
                        where: { id: sale.id },
                        data: {
                            shippingData: {
                                ...saleShipping,
                                loyalty: { ...loyalty, reversedAt: new Date().toISOString() },
                            },
                        },
                    });
                    if (redeem > 0 || earn > 0) {
                        await this.audit.log({
                            action: 'LOYALTY_REVERT',
                            actorId: approval.actorId,
                            approver: approval.approver,
                            saleId: sale.id,
                            saleCode: sale.code,
                            amount: redeem,
                            reason: approval.reason,
                            details: {
                                customerId: sale.userId,
                                redeemedReturned: redeem,
                                earnedReverted: earn,
                                balanceBefore,
                                balanceAfter,
                            },
                        }, tx);
                    }
                }
            }

            return updatedTicket;
        });

        if (voidNotification) {
            void this.telegram?.notifyOrderVoid(voidNotification);
        }
        return result;
    }

    async createTicket(saleId: string) {
        return (this.prisma as any).$transaction(async (tx: any) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${saleId}), 0)`;
            const existing = await tx.kitchenTicket.findFirst({ where: { saleId } });
            if (existing) return existing;
            const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { shippingData: true } });
            const isScheduled = !!(sale?.shippingData as any)?.scheduledFor;
            return tx.kitchenTicket.create({
                data: {
                    saleId,
                    status: TicketStatus.WAITING,
                    ...(isScheduled ? { label: 'PROGRAMADO' } : {}),
                },
            });
        });
    }

    /**
     * HTML para térmica 58mm (BciPagos / POS Chile).
     * Sin onload=print: la cocina imprime una sola vez desde el iframe.
     */
    async generatePrintHtml(ticketId: string, kind: 'kitchen' | 'account' = 'kitchen'): Promise<string> {
        const ticket = await (this.prisma as any).kitchenTicket.findUnique({
            where: { id: ticketId },
            include: {
                sale: {
                    include: {
                        items: {
                            include: {
                                sellingProduct: true,
                                recipeSnapshot: true,
                            },
                        },
                        table: true,
                        guest: true,
                        externalOrder: true,
                    },
                },
            },
        });

        if (!ticket) throw new NotFoundException(`Ticket ${ticketId} no encontrado`);
        const labeled = this.withTicketItems(ticket);

        const sale = labeled.sale;
        const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
        const channelRaw = String(labeled.label || (sale.externalOrder ? sale.channel : 'POS'));
        const channel = escapeHtml(channelRaw);
        const guestRaw = String(sale.guest?.name || [sale.customer?.name, sale.customer?.phone].filter(Boolean).join(' · ') || '').trim();
        // Evitar "MESA 2" + "2" redundante (comanda de mesa salía enorme y cortaba el plato)
        const guestRedundant = !guestRaw
            || channelRaw.toUpperCase().includes(guestRaw.toUpperCase())
            || (/^mesa\s*\d+$/i.test(channelRaw) && /^\d+$/.test(guestRaw));
        const guestName = guestRedundant ? '' : escapeHtml(guestRaw);
        const orderCode = escapeHtml(sale.code || sale.id.substring(0, 6).toUpperCase());
        const timeZone = 'America/Santiago';
        const time = new Date(ticket.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone });
        const date = new Date(ticket.createdAt).toLocaleDateString('es-CL', { timeZone });

        const cleanLabel = (label?: string) => String(label || '')
            .replace(/elige\s+hasta\s+\d+\s+prote[ií]nas?!?/gi, 'Proteínas')
            .replace(/elige\s+(tu\s+)?prote[ií]na(s)?/gi, 'Proteínas')
            .replace(/formato\s+o\s+tama[ñn]o/gi, 'Formato')
            .replace(/^[:\s\-!¡]+/, '')
            .replace(/[!¡]+$/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();

        const formatMods = (raw: any) => {
            const mods = raw
                ? (typeof raw === 'string' ? JSON.parse(raw) : raw)
                : {};
            // Negro sólido: el gris (#666) no se ve en impresoras térmicas.
            const lineStyle = 'padding-left:2mm;font-size:12px;font-weight:700;color:#000;word-break:break-word;';
            if (Array.isArray(mods)) {
                return mods.map((m: any) => `<div style="${lineStyle}">+ ${escapeHtml(m.name || m.optionName || m)}</div>`).join('');
            }
            const lines: string[] = [];
            const byGroup = new Map<string, string[]>();
            for (const g of mods.dynamicSelections || []) {
                if (g?.priceIsFinal) continue;
                const label = cleanLabel(g.displayName || g.groupName) || 'Opción';
                const names = (g.selectedOptions || []).map((o: any) => String(o?.name || '').trim()).filter(Boolean);
                if (!names.length) continue;
                byGroup.set(label, [...(byGroup.get(label) || []), ...names]);
            }
            for (const [label, names] of byGroup) {
                // Permitir repetir la misma opción (ej. Acevichado ×2 en "elige tu roll")
                const order: string[] = [];
                const counts = new Map<string, number>();
                for (const n of names) {
                    if (!counts.has(n)) order.push(n);
                    counts.set(n, (counts.get(n) || 0) + 1);
                }
                const pretty = order.map((n) => {
                    const q = counts.get(n) || 1;
                    return q > 1 ? `${n} ×${q}` : n;
                });
                lines.push(`${label}: ${pretty.join(', ')}`);
            }
            (mods.selectedProteinNames || []).forEach((n: string) => n && lines.push(String(n)));
            (mods.selectedProteins || []).forEach((n: string) => n && lines.push(String(n)));
            (mods.removedIngredients || []).forEach((n: string) => n && lines.push(`Sin ${n}`));
            (mods.extras || []).forEach((e: any) => {
                const name = typeof e === 'string' ? e : e?.name;
                if (name) lines.push(String(name));
            });
            return lines.map((line) => `<div style="${lineStyle}">+ ${escapeHtml(line)}</div>`).join('');
        };

        const isAccount = kind === 'account';
        const itemsHtml = sale.items.map((item: any) => {
            const rawName = item.sellingProduct?.name || item.productName || 'Producto';
            const name = escapeHtml(rawName);
            const qty = item.quantity || 1;
            const unit = Number(item.priceUnit || 0);
            const lineTotal = unit * qty;
            const modsHtml = formatMods(item.modifiers);
            const notes = item.note ? `<div style="padding-left:2mm;font-size:11px;font-weight:bold;word-break:break-word;">NOTA: ${escapeHtml(item.note)}</div>` : '';
            const packTitle = packSaleTitle(rawName, qty, item.modifiers);
            const title = packTitle ? escapeHtml(packTitle) : `${qty}x ${name}`;
            return `
                <div style="border-bottom:1px dashed #000;padding:5px 0;">
                    <div style="font-weight:900;font-size:14px;word-break:break-word;overflow-wrap:anywhere;">
                        ${title}${isAccount ? ` · $${lineTotal.toLocaleString('es-CL')}` : ''}
                    </div>
                    ${modsHtml}
                    ${notes}
                </div>`;
        }).join('');
        const saleTotal = Number(sale.total || 0);

        return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="x-comanda-paper" content="58mm">
    <style>
        /* BciPagos / POS-5890F 58mm: área imprimible real ~48mm (antes 58mm se recortaba a la derecha) */
        @page { size: 58mm auto; margin: 0; }
        * { box-sizing: border-box; }
        html, body {
            margin: 0;
            padding: 0;
            width: 48mm;
            max-width: 48mm;
            color: #000;
            background: #fff;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        body {
            font-family: 'Courier New', Courier, monospace;
            font-size: 11px;
            line-height: 1.3;
            padding: 2mm 2mm 18mm;
            word-break: break-word;
            overflow-wrap: anywhere;
        }
        .header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 6px; }
        .header h1 { font-size: 14px; margin: 0; letter-spacing: 0.5px; font-weight: 900; }
        .header .doc { font-size: 10px; margin-top: 3px; text-transform: uppercase; font-weight: 700; }
        .header .order { font-size: 18px; font-weight: 900; margin: 5px 0 2px; line-height: 1.1; }
        .header .code { font-size: 12px; font-weight: 900; }
        .meta { display: flex; justify-content: space-between; gap: 4px; font-size: 10px; font-weight: 700; margin-bottom: 6px; padding-bottom: 5px; border-bottom: 1px solid #000; }
        .note { margin-top: 6px; padding: 5px 0; border-top: 1px solid #000; border-bottom: 1px solid #000; font-size: 11px; font-weight: 900; word-break: break-word; }
        .footer { text-align: center; margin-top: 8px; padding-top: 6px; border-top: 2px solid #000; font-size: 10px; font-weight: 700; }
        .cut-feed { height: 12mm; }
        @media print {
            html, body { width: 48mm !important; max-width: 48mm !important; }
            body, body * { color: #000 !important; }
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>LO MAS RICO</h1>
        <div class="doc">${isAccount ? 'Cuenta interna' : 'Comanda cocina'}</div>
        <div class="order">${channel}</div>
        ${sale.scheduledLabel ? `<div style="font-size:13px;font-weight:900;margin-top:3px;">${escapeHtml(sale.scheduledLabel)}</div>` : ''}
        ${guestName ? `<div style="font-size:14px;font-weight:bold;margin-top:3px;">${guestName}</div>` : ''}
        ${ticket.batchNumber ? `<div style="font-size:11px;font-weight:700;margin-top:2px;">Tanda ${ticket.batchNumber}</div>` : ''}
        <div class="code">#${String(orderCode).replace(/^#+/, '')}</div>
    </div>
    <div class="meta">
        <span>${date}</span>
        <span>${time}</span>
    </div>
    ${itemsHtml}
    ${isAccount ? `<div style="margin-top:8px;border-top:2px solid #000;padding-top:6px;font-size:15px;font-weight:900;"><div>TOTAL</div><div>$${saleTotal.toLocaleString('es-CL')}</div></div><div style="text-align:center;margin-top:6px;font-size:10px;">Documento interno</div>` : ''}
    ${sale.note && !isAccount ? `<div class="note">NOTA<br>${escapeHtml(sale.note).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="footer">
        <div>${new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone })}</div>
    </div>
    <div class="cut-feed" aria-hidden="true"></div>
</body>
</html>`;
    }
}
