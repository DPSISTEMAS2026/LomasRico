import { Controller, Post, Get, Body, Param, Req, BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SalesService } from './sales.service';
import { CreateSaleDto } from './dto/create-sale.dto';
import { ValidateSaleItemDto } from './dto/validate-item.dto';
import { CASH_ROLES, KITCHEN_ROLES, MANAGER_ROLES, Public } from '../auth/access';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { StoreSettingsService, WEB_DELIVERY_PAUSED_MESSAGE } from '../store-settings/store-settings.service';
import { validateScheduledDateTime } from '../config/flags';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function webContact(raw: any) {
    const name = String(raw?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const phone = String(raw?.phone || '').replace(/[^\d+]/g, '');
    const email = String(raw?.email || '').trim().toLowerCase().slice(0, 120);
    if (name.length < 2) throw new BadRequestException('Ingresa tu nombre');
    if (phone.replace(/\D/g, '').length < 8) throw new BadRequestException('Ingresa un teléfono válido');
    if (!EMAIL_RE.test(email)) throw new BadRequestException('Ingresa un correo válido');
    return { name, phone, email, marketing: raw?.marketing === true };
}

@Controller('sales')
export class SalesController {
    constructor(
        private readonly salesService: SalesService,
        private readonly audit: AuditService,
        private readonly store: StoreSettingsService,
        private readonly prisma: PrismaService,
    ) { }

    /**
     * Abierto para el checkout web. Solo caja (con sesión) puede crear ventas POS,
     * fijar estado, turno, descuentos o asignar el cliente.
     */
    @Public()
    @Post()
    async create(@Body() createSaleDto: CreateSaleDto, @Req() req: any) {
        const user = req.user;
        const requestedChannel = String((createSaleDto as any)?.channel || 'WEB').toUpperCase();
        if (user && CASH_ROLES.includes(user.role)) {
            (createSaleDto as any).operator = { id: user.userId, role: user.role };
            const shipping = (createSaleDto as any).shippingData;
            if (shipping?.contact) {
                const name = String(shipping.contact.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
                const phone = String(shipping.contact.phone || '').replace(/[^\d+]/g, '').slice(0, 16);
                if (name || phone) shipping.contact = { name, phone };
                else delete shipping.contact;
            }
            const sale: any = await this.salesService.create(createSaleDto);
            if (Number(sale?.discount) > 0) {
                const alreadyLogged = await this.prisma.auditLog.findFirst({
                    where: { action: 'DISCOUNT', saleId: sale.id },
                    select: { id: true },
                });
                if (!alreadyLogged) {
                    await this.audit.log({
                        action: 'DISCOUNT',
                        actorId: user.userId,
                        saleId: sale.id,
                        saleCode: sale.code,
                        amount: Number(sale.discount),
                        reason: (createSaleDto as any).discountReason || null,
                        details: { discountType: sale.discountType, total: Number(sale.total) },
                    });
                }
            }
            return sale;
        }
        if (requestedChannel !== 'WEB') {
            if (!user) throw new UnauthorizedException('Tu sesión venció. Vuelve a ingresar con tu PIN.');
            throw new ForbiddenException('Solo personal autorizado de caja puede registrar ventas.');
        }
        if (!(await this.store.isWebOrdersEnabled())) {
            throw new ForbiddenException('Los pedidos web aún no están disponibles');
        }
        const body = createSaleDto as any;
        const rawScheduledFor = String(body.scheduledFor || body.shippingData?.scheduledFor || '').trim();
        let scheduled: { iso: string; label: string } | null = null;
        if (rawScheduledFor) {
            const webHours = await this.store.getWebHours();
            const check = validateScheduledDateTime(rawScheduledFor, webHours);
            if (!check.ok) {
                throw new BadRequestException(check.message);
            }
            scheduled = { iso: check.iso, label: check.label };
        } else {
            const hours = await this.store.getStatus();
            if (!hours.open) {
                throw new ForbiddenException(
                    hours.closedToday
                        ? 'Hoy no estamos recibiendo pedidos web'
                        : `Estamos cerrados. Recibimos pedidos de ${hours.opensAt} a ${hours.closesAt}`,
                );
            }
        }
        const contact = webContact(body.contact);
        const address = String(body.shippingData?.address || '').trim().slice(0, 200);
        if (address && !(await this.store.isWebDeliveryEnabled())) {
            throw new ForbiddenException(WEB_DELIVERY_PAUSED_MESSAGE);
        }
        const rawPropType = String(body.shippingData?.propertyType || 'HOUSE').trim().toUpperCase();
        const propertyType: 'HOUSE' | 'APARTMENT' = rawPropType === 'APARTMENT' ? 'APARTMENT' : 'HOUSE';
        const apartment = String(body.shippingData?.apartment || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        const deliveryInstructions = String(body.shippingData?.deliveryInstructions || '').trim().replace(/\s+/g, ' ').slice(0, 140);
        if (address && propertyType === 'APARTMENT' && !apartment) {
            throw new BadRequestException('Ingresa el número de departamento');
        }
        const aptDisplay = apartment
            ? (/^(depto|dpto|dept|of\.?|oficina|piso|torre)\b/i.test(apartment) ? apartment : `Depto ${apartment}`)
            : '';
        const note = String(body.note || '').trim().slice(0, 200);
        const promotionCode = String(body.promotionCode || '').trim().toUpperCase().slice(0, 40) || undefined;
        const rawPointsToRedeem = Math.floor(Number(body.pointsToRedeem) || 0);
        const pointsToRedeem = user?.role === 'CUSTOMER' && rawPointsToRedeem > 0 ? rawPointsToRedeem : undefined;
        return this.salesService.create({
            channel: 'WEB',
            items: body.items,
            userId: user?.role === 'CUSTOMER' ? user.userId : undefined,
            fulfillmentType: address ? 'DELIVERY' : 'TAKEAWAY',
            promotionCode,
            pointsToRedeem,
            shippingData: address
                ? {
                    address,
                    coordinates: body.shippingData?.coordinates,
                    propertyType,
                    ...(apartment ? { apartment } : {}),
                    ...(deliveryInstructions ? { deliveryInstructions } : {}),
                    ...(scheduled ? { scheduledFor: scheduled.iso, scheduledLabel: scheduled.label } : {}),
                    contact,
                }
                : {
                    contact,
                    ...(scheduled ? { scheduledFor: scheduled.iso, scheduledLabel: scheduled.label } : {}),
                },
            note: [
                scheduled ? `PROGRAMADO: ${scheduled.label}` : '',
                `Cliente: ${contact.name} · ${contact.phone}`,
                address ? `Despacho: ${address}${aptDisplay ? ` · ${aptDisplay}` : ''}` : 'Retiro en local',
                address && deliveryInstructions ? `Ref: ${deliveryInstructions}` : '',
                promotionCode ? `Cupón: ${promotionCode}` : '',
                note,
            ].filter(Boolean).join('\n'),
        } as any);
    }

    /** Lo usa la tienda al volver de Mercado Pago, si el navegador no abre la pantalla de éxito. */
    @Public()
    @Get('public/:id/payment')
    publicPayment(@Param('id') id: string) {
        return this.salesService.publicPayment(id);
    }

    @Roles(...MANAGER_ROLES)
    @Get()
    findAll() {
        return this.salesService.findAll();
    }

    @Public()
    @Post('validate-item')
    validateItem(@Body() validateDto: ValidateSaleItemDto) {
        return this.salesService.validateItem(validateDto);
    }

    @Roles(...CASH_ROLES)
    @Post(':id/status')
    updateStatus(@Param('id') id: string, @Body() body: { status: string }) {
        return this.salesService.updateStatus(id, body.status);
    }

    /** Quitar productos cobrados de más: cualquier persona del local lo pide, autoriza caja/admin con PIN. */
    @Roles(...KITCHEN_ROLES)
    @Post(':id/void-items')
    async voidItems(
        @Param('id') id: string,
        @Body() body: { items: { saleItemId: string; quantity: number }[]; approvalPin?: string; reason?: string },
        @Req() req: any,
    ) {
        const { approver, reason } = await this.audit.authorize(req, body?.approvalPin, body?.reason);
        return this.salesService.voidItems(id, body?.items, { actorId: req.user?.userId, approver, reason });
    }
}
