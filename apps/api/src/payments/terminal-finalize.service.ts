import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SalesService } from '../sales/sales.service';
import { TuuTerminalService } from './tuu-terminal.service';

const WATCH_INTERVAL_MS = 4_000;
const COMPLETED_GRACE_MS = 8_000; // Da margen al navegador abierto para registrar primero sin carrera
const MAX_WATCH_ATTEMPTS = 45; // ~3 minutos

export interface PosTerminalDraft {
    items: Array<{
        sellingProductId?: string;
        productVariantId?: string;
        quantity: number;
        modifiers?: any;
    }>;
    paymentMethod?: string;
    shiftId?: string;
    userId?: string;
    shippingData?: any;
    discount?: number;
    discountType?: 'PERCENT' | 'FIXED';
    discountReason?: string;
    note?: string;
    fulfillmentType?: string;
    tipPercent?: number;
    tipAmount?: number;
    itemsSummary?: string[];
}

/**
 * Respaldo en servidor para cobros con Point/TUU:
 * Si el celular/navegador se bloquea, cierra o pierde señal después de enviar el cobro a la máquina,
 * el backend igual detecta el COMPLETED y crea la venta + auditoría de descuento + comanda en Cocina.
 * Es 100% idempotente con POST /sales gracias al advisory lock por terminalPaymentKey.
 */
@Injectable()
export class TerminalFinalizeService implements OnModuleDestroy {
    private readonly logger = new Logger(TerminalFinalizeService.name);
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly inFlight = new Set<string>();

    constructor(
        private readonly prisma: PrismaService,
        private readonly audit: AuditService,
        private readonly terminal: TuuTerminalService,
        private readonly sales: SalesService,
    ) {}

    onModuleDestroy() {
        for (const timer of this.timers.values()) clearTimeout(timer);
        this.timers.clear();
    }

    stop(key: string) {
        const timer = this.timers.get(key);
        if (timer) {
            clearTimeout(timer);
            this.timers.delete(key);
        }
    }

    watchPosDraft(key: string, draft: PosTerminalDraft, operator: { id: string; role: string }) {
        if (!key || !Array.isArray(draft?.items) || draft.items.length === 0) return;
        this.stop(key);
        let attempts = 0;
        let completedSeenAt: number | null = null;

        const tick = async () => {
            this.timers.delete(key);
            attempts += 1;
            try {
                // Si el navegador ya registró la venta, terminamos sin consultar la Point.
                const existing = await this.prisma.sale.findFirst({
                    where: { shippingData: { path: ['terminalPayment', 'key'], equals: key } },
                    select: { id: true, code: true },
                });
                if (existing) return;

                const st = await this.terminal.status(key);
                if (st.status === 'COMPLETED') {
                    if (completedSeenAt === null) {
                        completedSeenAt = Date.now();
                        this.timers.set(key, setTimeout(() => void tick(), COMPLETED_GRACE_MS));
                        return;
                    }
                    await this.finalizePosDraft(key, draft, operator);
                    return;
                }
                if (st.status === 'FAILED' || st.status === 'CANCELED') {
                    return;
                }
            } catch (err) {
                this.logger.warn(
                    `TerminalFinalize poll ${key.slice(0, 8)} #${attempts}: ${err instanceof Error ? err.message : 'error'}`,
                );
            }
            if (attempts < MAX_WATCH_ATTEMPTS) {
                this.timers.set(key, setTimeout(() => void tick(), WATCH_INTERVAL_MS));
            }
        };

        this.timers.set(key, setTimeout(() => void tick(), WATCH_INTERVAL_MS));
    }

    private async finalizePosDraft(key: string, draft: PosTerminalDraft, operator: { id: string; role: string }) {
        if (this.inFlight.has(key)) return;
        this.inFlight.add(key);
        try {
            const { itemsSummary: _summary, ...cleanDraft } = draft;
            const sale: any = await this.sales.create({
                ...cleanDraft,
                channel: 'POS',
                fulfillmentType: cleanDraft.fulfillmentType || 'TAKEAWAY',
                terminalPaymentKey: key,
                operator,
            } as any);

            if (sale?.id && Number(sale?.discount) > 0) {
                const alreadyLogged = await this.prisma.auditLog.findFirst({
                    where: { action: 'DISCOUNT', saleId: sale.id },
                    select: { id: true },
                });
                if (!alreadyLogged) {
                    await this.audit.log({
                        action: 'DISCOUNT',
                        actorId: operator.id,
                        saleId: sale.id,
                        saleCode: sale.code,
                        amount: Number(sale.discount),
                        reason: cleanDraft.discountReason || null,
                        details: { discountType: sale.discountType, total: Number(sale.total), autoFinalized: true },
                    });
                }
            }
            this.logger.log(`TerminalFinalize aseguró venta ${sale?.code || '?'} para cobro ${key.slice(0, 8)}`);
        } catch (err) {
            this.logger.error(
                `TerminalFinalize falló al crear venta para ${key.slice(0, 8)}: ${err instanceof Error ? err.message : String(err)}`,
            );
        } finally {
            this.inFlight.delete(key);
        }
    }
}
