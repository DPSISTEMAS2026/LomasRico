import { Injectable, Logger, NotFoundException, ConflictException, BadRequestException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

const DAYS_OF_WEEK = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const;

function getChileClock(now = new Date()) {
    const ymd = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);
    const weekdayStr = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Santiago',
        weekday: 'long',
    }).format(now).toUpperCase();
    const hmParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Santiago',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(now);
    const hour = Number(hmParts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const minute = Number(hmParts.find((p) => p.type === 'minute')?.value ?? 0);
    return {
        ymd,
        dayName: DAYS_OF_WEEK.includes(weekdayStr as any) ? weekdayStr : 'MONDAY',
        nowMinutes: hour * 60 + minute,
    };
}

function parseMinutes(hhmm?: string | null): number | null {
    if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return null;
    const [h, m] = hhmm.trim().split(':').map(Number);
    return h * 60 + (m || 0);
}

function isWithinTimeWindow(nowMinutes: number, startTime?: string | null, endTime?: string | null): { ok: boolean; reason?: string } {
    const start = parseMinutes(startTime);
    const end = parseMinutes(endTime);
    if (start === null && end === null) return { ok: true };
    if (start !== null && end !== null) {
        if (start <= end) {
            if (nowMinutes < start) return { ok: false, reason: 'La promoción aún no está disponible en este horario' };
            if (nowMinutes > end) return { ok: false, reason: 'El horario de la promoción ha finalizado hoy' };
            return { ok: true };
        }
        // Cruza medianoche (ej. 21:00 a 01:00)
        const ok = nowMinutes >= start || nowMinutes <= end;
        return ok ? { ok: true } : { ok: false, reason: 'La promoción no está disponible en este horario' };
    }
    if (start !== null && nowMinutes < start) return { ok: false, reason: 'La promoción aún no está disponible en este horario' };
    if (end !== null && nowMinutes > end) return { ok: false, reason: 'El horario de la promoción ha finalizado hoy' };
    return { ok: true };
}

export interface EvaluateOrderLine {
    sellingProductId?: string | null;
    quantity: number;
    unitPrice?: number;
}

export interface EvaluatedPromotion {
    id: string;
    code: string;
    title: string;
    description?: string | null;
    discountType: string;
    discountValue: number;
    discountAmount: number;
    freeShipping: boolean;
    message: string;
}

const BANNER_CACHE_TTL_MS = 60_000;
const DEFAULT_BANNERS_SEED_ACTION = 'DEFAULT_BANNERS_SEEDED';

const DEFAULT_WEB_BANNERS = [
    {
        code: 'BANNER_DEFAULT_ACEVICHADO',
        title: 'Acevichado Lo Más Rico',
        description: '¡Un roll lleno de sabor!',
        bannerDesktopUrl: 'https://lomasrico.cl/assets/banners/acevichado-desktop.jpg?v=5',
        bannerMobileUrl: 'https://lomasrico.cl/assets/banners/acevichado-mobile.jpg?v=5',
    },
    {
        code: 'BANNER_DEFAULT_CEVICHE',
        title: 'Ceviche Tradicional',
        description: '¡Frescura que se disfruta!',
        bannerDesktopUrl: 'https://lomasrico.cl/assets/banners/ceviche-desktop.jpg?v=5',
        bannerMobileUrl: 'https://lomasrico.cl/assets/banners/ceviche-mobile.jpg?v=5',
    },
    {
        code: 'BANNER_DEFAULT_GOHAN',
        title: '¡Elige tu Gohan!',
        description: 'Tu próximo antojo está aquí',
        bannerDesktopUrl: 'https://lomasrico.cl/assets/banners/gohan-desktop.jpg?v=5',
        bannerMobileUrl: 'https://lomasrico.cl/assets/banners/gohan-mobile.jpg?v=5',
    },
];

@Injectable()
export class PromotionsService implements OnModuleInit {
    private readonly logger = new Logger(PromotionsService.name);
    private bannerCache: { at: number; rows: any[] } | null = null;

    constructor(private readonly prisma: PrismaService) {}

    async onModuleInit() {
        await this.ensureDefaultBanners().catch((err) =>
            this.logger.warn(`[Promotions] No se pudieron inicializar banners por defecto: ${err?.message}`),
        );
    }

    private async ensureDefaultBanners() {
        const seeded = await this.prisma.auditLog.findFirst({
            where: { action: DEFAULT_BANNERS_SEED_ACTION },
            select: { id: true },
        });
        if (seeded) return;

        for (const b of DEFAULT_WEB_BANNERS) {
            const exists = await this.prisma.promotion.findUnique({ where: { code: b.code }, select: { id: true } });
            if (!exists) {
                await this.prisma.promotion.create({
                    data: {
                        code: b.code,
                        title: b.title,
                        description: b.description,
                        discountType: 'PERCENT',
                        discountValue: 0,
                        isActive: true,
                        bannerImageUrl: b.bannerDesktopUrl,
                        bannerDesktopUrl: b.bannerDesktopUrl,
                        bannerMobileUrl: b.bannerMobileUrl,
                    },
                });
            }
        }
        await this.prisma.auditLog.create({
            data: {
                action: DEFAULT_BANNERS_SEED_ACTION,
                reason: 'Carga inicial de los 3 banners web por defecto en Marketing',
            },
        });
        this.invalidateBannerCache();
        this.logger.log('[Promotions] 3 banners web por defecto cargados en Marketing');
    }

    private invalidateBannerCache() {
        this.bannerCache = null;
    }

    private validateScheduleAndLimits(promo: any): string | null {
        if (!promo.isActive) return 'Promoción inactiva';

        const { ymd, dayName, nowMinutes } = getChileClock();
        const startYmd = promo.startDate ? new Date(promo.startDate).toISOString().slice(0, 10) : null;
        const endYmd = promo.endDate ? new Date(promo.endDate).toISOString().slice(0, 10) : null;

        if (startYmd && ymd < startYmd) return 'Promoción aún no ha comenzado';
        if (endYmd && ymd > endYmd) return 'Promoción expirada';
        if (promo.maxUses && promo.currentUses >= promo.maxUses) return 'Promoción agotada';

        if (promo.activeDays) {
            try {
                const daysArr = JSON.parse(promo.activeDays);
                if (Array.isArray(daysArr) && daysArr.length > 0 && !daysArr.includes(dayName)) {
                    return 'La promoción no está activa el día de hoy';
                }
            } catch {}
        }

        const timeCheck = isWithinTimeWindow(nowMinutes, promo.startTime, promo.endTime);
        if (!timeCheck.ok) return timeCheck.reason || 'Fuera de horario de promoción';

        return null;
    }

    async findAll() {
        return this.prisma.promotion.findMany({
            include: { targetProduct: true },
            orderBy: { createdAt: 'desc' },
        });
    }

    /**
     * Retorna promociones activas que tienen banner (para el carrusel de la web).
     * Filtra primero por fecha, día y horario chileno y luego limita hasta 8 banners.
     */
    async findActiveBanners() {
        const now = Date.now();
        let all = this.bannerCache && now - this.bannerCache.at < BANNER_CACHE_TTL_MS ? this.bannerCache.rows : null;
        if (!all) {
            all = await this.prisma.promotion.findMany({
                where: {
                    isActive: true,
                    OR: [
                        { bannerDesktopUrl: { not: null } },
                        { bannerMobileUrl: { not: null } },
                        { bannerImageUrl: { not: null } },
                    ],
                },
                select: {
                    id: true,
                    code: true,
                    title: true,
                    description: true,
                    discountType: true,
                    discountValue: true,
                    isActive: true,
                    startDate: true,
                    endDate: true,
                    activeDays: true,
                    startTime: true,
                    endTime: true,
                    maxUses: true,
                    currentUses: true,
                    bannerImageUrl: true,
                    bannerDesktopUrl: true,
                    bannerMobileUrl: true,
                },
                orderBy: { createdAt: 'desc' },
            });
            this.bannerCache = { at: now, rows: all };
        }

        return all
            .filter((p) => !this.validateScheduleAndLimits(p))
            .slice(0, 8)
            .map((p) => {
                const discountValue = Number(p.discountValue) || 0;
                const hasCoupon =
                    !String(p.code || '').startsWith('BANNER_') &&
                    (discountValue > 0 || p.discountType === 'FREE_SHIPPING');
                return {
                    id: p.id,
                    title: p.title,
                    description: p.description,
                    code: hasCoupon ? p.code : null,
                    hasCoupon,
                    desktopUrl: p.bannerDesktopUrl || p.bannerImageUrl || p.bannerMobileUrl,
                    mobileUrl: p.bannerMobileUrl || p.bannerImageUrl || p.bannerDesktopUrl,
                    discountType: p.discountType,
                    discountValue,
                };
            });
    }

    async findOne(id: string) {
        const promo = await this.prisma.promotion.findUnique({
            where: { id },
            include: { targetProduct: true },
        });
        if (!promo) throw new NotFoundException('Promoción no encontrada');
        return promo;
    }

    async findByCode(code: string) {
        const normalized = String(code || '').trim().toUpperCase();
        if (!normalized) throw new BadRequestException('Ingresa un código de descuento');

        const promo = await this.prisma.promotion.findUnique({
            where: { code: normalized },
            include: { targetProduct: true },
        });
        if (!promo) throw new NotFoundException('Código de promoción no válido');

        const failureReason = this.validateScheduleAndLimits(promo);
        if (failureReason) throw new ConflictException(failureReason);

        return promo;
    }

    async evaluateForOrder(params: {
        code: string;
        subtotal: number;
        lines?: EvaluateOrderLine[];
        fulfillmentType?: 'DELIVERY' | 'TAKEAWAY';
    }): Promise<EvaluatedPromotion> {
        const promo = await this.findByCode(params.code);
        const subtotal = Math.max(0, Math.round(Number(params.subtotal) || 0));
        const minOrder = Math.max(0, Math.round(Number(promo.minOrderAmount) || 0));

        if (minOrder > 0 && subtotal < minOrder) {
            throw new BadRequestException(
                `Este código requiere una compra mínima de $${minOrder.toLocaleString('es-CL')}`,
            );
        }

        const rawVal = Number(promo.discountValue) || 0;
        let discountAmount = 0;
        let freeShipping = false;
        let message = promo.title;

        if (promo.discountType === 'FREE_SHIPPING') {
            if (params.fulfillmentType && params.fulfillmentType !== 'DELIVERY') {
                throw new BadRequestException('Este cupón de envío gratis aplica solo para pedidos con Delivery');
            }
            freeShipping = true;
            message = 'Envío gratis aplicado';
        } else if (promo.discountType === 'PERCENT') {
            if (rawVal <= 0) throw new BadRequestException('Este código no tiene un descuento configurable válido');
            const pct = Math.min(Math.max(rawVal, 0), 100);
            discountAmount = Math.min(subtotal, Math.round((subtotal * pct) / 100));
            message = `${pct}% de descuento aplicado`;
        } else if (promo.discountType === 'FIXED') {
            if (rawVal <= 0) throw new BadRequestException('Este código no tiene un descuento configurable válido');
            discountAmount = Math.min(subtotal, Math.round(rawVal));
            message = `$${discountAmount.toLocaleString('es-CL')} de descuento aplicado`;
        } else if (promo.discountType === 'ITEM_DISCOUNT') {
            if (!promo.targetProductId) {
                throw new BadRequestException('Promoción mal configurada: falta producto objetivo');
            }
            const matchingLines = (params.lines || []).filter(
                (l) => l.sellingProductId && l.sellingProductId === promo.targetProductId,
            );
            if (matchingLines.length === 0) {
                const productName = promo.targetProduct?.name || 'el producto seleccionado';
                throw new BadRequestException(`Este cupón aplica solo al llevar "${productName}" en tu carrito`);
            }
            let totalItemDiscount = 0;
            for (const line of matchingLines) {
                const qty = Math.max(1, Number(line.quantity) || 1);
                const unitPrice = line.unitPrice !== undefined ? Number(line.unitPrice) : rawVal;
                const perUnit = Math.min(Math.max(0, unitPrice), Math.max(0, Math.round(rawVal)));
                totalItemDiscount += perUnit * qty;
            }
            discountAmount = Math.min(subtotal, totalItemDiscount);
            message = `Descuento aplicado en ${promo.targetProduct?.name || 'producto'} (-$${discountAmount.toLocaleString('es-CL')})`;
        }

        if (!freeShipping && discountAmount <= 0) {
            throw new BadRequestException('Este código no genera descuento sobre el pedido actual');
        }

        return {
            id: promo.id,
            code: promo.code,
            title: promo.title,
            description: promo.description,
            discountType: promo.discountType,
            discountValue: rawVal,
            discountAmount,
            freeShipping,
            message,
        };
    }

    async create(data: {
        code: string;
        title: string;
        description?: string;
        discountType: string;
        discountValue: number;
        isActive?: boolean;
        startDate?: string;
        endDate?: string;
        minOrderAmount?: number;
        maxUses?: number;
        targetProductId?: string;
        bannerImageKey?: string;
        bannerImageUrl?: string;
        bannerDesktopUrl?: string;
        bannerMobileUrl?: string;
        activeDays?: string;
        startTime?: string;
        endTime?: string;
    }) {
        const generatedCode = data.code ? data.code.toUpperCase().replace(/\s+/g, '') : `BANNER_${Date.now()}`;

        // Check unique
        const exists = await this.prisma.promotion.findUnique({ where: { code: generatedCode } });
        if (exists) throw new ConflictException(`El código "${generatedCode}" ya existe`);

        const created = await this.prisma.promotion.create({
            data: {
                code: generatedCode,
                title: data.title || 'Banner Sin Título',
                description: data.description,
                discountType: data.discountType as any,
                discountValue: data.discountValue || 0,
                isActive: data.isActive ?? true,
                startDate: data.startDate ? new Date(data.startDate) : null,
                endDate: data.endDate ? new Date(data.endDate) : null,
                activeDays: data.activeDays || null,
                startTime: data.startTime || null,
                endTime: data.endTime || null,
                minOrderAmount: data.minOrderAmount ?? 0,
                maxUses: data.maxUses ?? null,
                targetProductId: data.targetProductId || null,
                bannerImageKey: data.bannerImageKey || null,
                bannerImageUrl: data.bannerImageUrl || null,
                bannerDesktopUrl: (data as any).bannerDesktopUrl || null,
                bannerMobileUrl: (data as any).bannerMobileUrl || null,
            },
            include: { targetProduct: true },
        });
        this.invalidateBannerCache();
        return created;
    }

    async update(id: string, data: any) {
        await this.findOne(id); // ensure exists

        const updateData: any = { ...data };
        if (data.code) updateData.code = data.code.toUpperCase().replace(/\s+/g, '');
        if (data.startDate !== undefined) updateData.startDate = data.startDate ? new Date(data.startDate) : null;
        if (data.endDate !== undefined) updateData.endDate = data.endDate ? new Date(data.endDate) : null;
        if (data.activeDays !== undefined) updateData.activeDays = data.activeDays || null;
        if (data.startTime !== undefined) updateData.startTime = data.startTime || null;
        if (data.endTime !== undefined) updateData.endTime = data.endTime || null;

        const updated = await this.prisma.promotion.update({
            where: { id },
            data: updateData,
            include: { targetProduct: true },
        });
        this.invalidateBannerCache();
        return updated;
    }

    async remove(id: string) {
        await this.findOne(id);
        const deleted = await this.prisma.promotion.delete({ where: { id } });
        this.invalidateBannerCache();
        return deleted;
    }

    async redeemCode(code: string) {
        const promo = await this.findByCode(code); // validates

        // Increment usage
        await this.prisma.promotion.update({
            where: { id: promo.id },
            data: { currentUses: { increment: 1 } },
        });
        this.invalidateBannerCache();

        this.logger.log(`[Promo] Code "${code}" redeemed. Uses: ${promo.currentUses + 1}/${promo.maxUses || '∞'}`);
        return promo;
    }
}
