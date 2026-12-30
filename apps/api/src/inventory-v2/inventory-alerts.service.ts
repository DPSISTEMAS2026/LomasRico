import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { AvailabilityService } from '../availability/availability.service';
import { setStrictInventoryCache } from '../config/flags';
import { PrismaService } from '../database/prisma.service';
import { BrevoService, logoSrc } from '../mail/brevo.service';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service';

export interface BuySuggestionItem {
    id: string;
    name: string;
    category: string;
    unit: string;
    currentStock: number;
    minStockThreshold: number;
    targetStock: number;
    suggestedBuy: number;
    estimatedCost: number;
    supplier: string;
    trackStock: boolean;
    status: 'OUT' | 'LOW';
}

@Injectable()
export class InventoryAlertsService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger('InventoryAlerts');
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly prisma: PrismaService,
        private readonly brevo: BrevoService,
        private readonly availability: AvailabilityService,
        @Optional() private readonly telegram?: TelegramNotifierService,
    ) {}

    onModuleInit() {
        if (process.env.INVENTORY_ALERTS_CRON === 'true') {
            void this.scheduleNextDaily();
            this.logger.log('⏰ Cron de alertas de inventario activado');
        } else {
            this.logger.log('⏸️ Cron automático de alertas de inventario en pausa (INVENTORY_ALERTS_CRON != true)');
        }
    }

    onModuleDestroy() {
        if (this.timer) clearTimeout(this.timer);
    }

    async getSettings() {
        const defaults = {
            id: 'default',
            recipientEmail: 'd.diazaraya19@gmail.com',
            ccEmails: null,
            lowStockEnabled: true,
            dailySummaryEnabled: true,
            dailySummaryHour: 21,
            dailySummaryMinute: 30,
            includeZeroStock: true,
            onlyTrackedItems: true,
            strictStockEnabled: false,
            lastDailySentAt: null,
        };
        try {
            let settings = await (this.prisma as any).inventoryAlertSettings.findUnique({
                where: { id: 'default' },
            });
            if (!settings) {
                settings = await (this.prisma as any).inventoryAlertSettings.create({
                    data: {
                        id: 'default',
                        recipientEmail: defaults.recipientEmail,
                        lowStockEnabled: true,
                        dailySummaryEnabled: true,
                        dailySummaryHour: 21,
                        dailySummaryMinute: 30,
                        includeZeroStock: true,
                        onlyTrackedItems: true,
                        strictStockEnabled: false,
                    },
                });
            }
            return settings;
        } catch (err: any) {
            this.logger.warn(`InventoryAlertSettings fallback (columna/tabla pendiente en DB): ${err?.message || err}`);
            return defaults;
        }
    }

    async updateSettings(dto: Partial<{
        recipientEmail: string;
        ccEmails: string | null;
        lowStockEnabled: boolean;
        dailySummaryEnabled: boolean;
        dailySummaryHour: number;
        dailySummaryMinute: number;
        includeZeroStock: boolean;
        onlyTrackedItems: boolean;
        strictStockEnabled: boolean;
    }>) {
        await this.getSettings();
        const updated = await (this.prisma as any).inventoryAlertSettings.update({
            where: { id: 'default' },
            data: {
                ...(dto.recipientEmail !== undefined ? { recipientEmail: String(dto.recipientEmail).trim().toLowerCase() } : {}),
                ...(dto.ccEmails !== undefined ? { ccEmails: dto.ccEmails ? String(dto.ccEmails).trim() : null } : {}),
                ...(dto.lowStockEnabled !== undefined ? { lowStockEnabled: Boolean(dto.lowStockEnabled) } : {}),
                ...(dto.dailySummaryEnabled !== undefined ? { dailySummaryEnabled: Boolean(dto.dailySummaryEnabled) } : {}),
                ...(dto.dailySummaryHour !== undefined ? { dailySummaryHour: Math.max(0, Math.min(23, Number(dto.dailySummaryHour))) } : {}),
                ...(dto.dailySummaryMinute !== undefined ? { dailySummaryMinute: Math.max(0, Math.min(59, Number(dto.dailySummaryMinute))) } : {}),
                ...(dto.includeZeroStock !== undefined ? { includeZeroStock: Boolean(dto.includeZeroStock) } : {}),
                ...(dto.onlyTrackedItems !== undefined ? { onlyTrackedItems: Boolean(dto.onlyTrackedItems) } : {}),
                ...(dto.strictStockEnabled !== undefined ? { strictStockEnabled: Boolean(dto.strictStockEnabled) } : {}),
            },
        });
        if (dto.strictStockEnabled !== undefined) {
            setStrictInventoryCache(Boolean(updated.strictStockEnabled));
            this.availability.invalidateCache();
        }
        if (process.env.INVENTORY_ALERTS_CRON === 'true') {
            void this.scheduleNextDaily();
        }
        return updated;
    }

    /**
     * Genera la lista de insumos bajo mínimo o agotados y cuánto comprar para mañana.
     */
    async getBuyListPreview(): Promise<{
        settings: any;
        brevoReady: boolean;
        outOfStock: BuySuggestionItem[];
        lowStock: BuySuggestionItem[];
        totalEstimatedCost: number;
    }> {
        const settings = await this.getSettings();
        const items = await (this.prisma as any).inventoryItem.findMany({
            where: {
                isActive: true,
                ...(settings.onlyTrackedItems ? { trackStock: true } : {}),
            },
            orderBy: [{ currentStock: 'asc' }, { name: 'asc' }],
        });

        const outOfStock: BuySuggestionItem[] = [];
        const lowStock: BuySuggestionItem[] = [];

        for (const item of items) {
            const stock = Number(item.currentStock) || 0;
            const min = Number(item.minStockThreshold) || 0;
            const target = Number(item.targetStock) > min ? Number(item.targetStock) : Math.max(min * 2, 1);

            const isOut = stock <= 0 && settings.includeZeroStock;
            const isLow = stock > 0 && min > 0 && stock <= min;
            if (!isOut && !isLow) continue;

            const suggestedBuy = Math.max(0, Math.round((target - Math.max(0, stock)) * 100) / 100);
            const cost = Number(item.costPerUnit) || 0;
            const row: BuySuggestionItem = {
                id: item.id,
                name: item.name,
                category: item.category || 'GENERAL',
                unit: item.unit,
                currentStock: stock,
                minStockThreshold: min,
                targetStock: target,
                suggestedBuy,
                estimatedCost: Math.round(suggestedBuy * cost),
                supplier: item.supplier || '',
                trackStock: item.trackStock === true,
                status: stock <= 0 ? 'OUT' : 'LOW',
            };
            if (row.status === 'OUT') outOfStock.push(row);
            else lowStock.push(row);
        }

        const totalEstimatedCost = [...outOfStock, ...lowStock].reduce((s, r) => s + r.estimatedCost, 0);
        return {
            settings,
            brevoReady: this.brevo.isConfigured(),
            outOfStock,
            lowStock,
            totalEstimatedCost,
        };
    }

    /**
     * Envía un correo de prueba con el formato real de alerta / lista de compras de mañana.
     */
    async sendTestAlert(overrideEmail?: string) {
        const preview = await this.getBuyListPreview();
        const recipient = (overrideEmail || preview.settings.recipientEmail || 'd.diazaraya19@gmail.com').trim().toLowerCase();

        const realItems = [...preview.outOfStock, ...preview.lowStock];
        const isSample = realItems.length === 0;
        const rowsToShow: BuySuggestionItem[] = isSample
            ? [
                  {
                      id: 'sample-1',
                      name: 'Salmón (ejemplo de prueba)',
                      category: 'PROTEÍNAS',
                      unit: 'KG',
                      currentStock: 1.2,
                      minStockThreshold: 3,
                      targetStock: 8,
                      suggestedBuy: 6.8,
                      estimatedCost: 57800,
                      supplier: 'Pesquera',
                      trackStock: true,
                      status: 'LOW',
                  },
                  {
                      id: 'sample-2',
                      name: 'Limón Sutil (ejemplo de prueba)',
                      category: 'VERDURAS',
                      unit: 'KG',
                      currentStock: 0,
                      minStockThreshold: 4,
                      targetStock: 10,
                      suggestedBuy: 10,
                      estimatedCost: 25000,
                      supplier: 'Vega',
                      trackStock: true,
                      status: 'OUT',
                  },
              ]
            : realItems;

        const subject = isSample
            ? '[Prueba] Lista de compras para mañana y bajo stock — Lo Más Rico'
            : `Lista de compras para mañana (${rowsToShow.length} insumos) — Lo Más Rico`;

        const html = this.buildEmailHtml({
            title: isSample ? 'Prueba de Avisos de Inventario' : 'Compras sugeridas para mañana',
            subtitle: isSample
                ? 'Hoy no tienes insumos reales bajo mínimo, así que incluimos 2 ejemplos de cómo te llegará cada noche.'
                : `Tienes ${preview.outOfStock.length} insumos agotados y ${preview.lowStock.length} bajo el mínimo configurado.`,
            rows: rowsToShow,
            isSample,
        });

        return this.deliverEmail('TEST', recipient, subject, html, rowsToShow.length);
    }

    /**
     * Envía el resumen diario de compras para mañana al correo del dueño.
     */
    async sendDailyBuyList(overrideEmail?: string) {
        const preview = await this.getBuyListPreview();
        const recipient = (overrideEmail || preview.settings.recipientEmail || 'd.diazaraya19@gmail.com').trim().toLowerCase();
        const rows = [...preview.outOfStock, ...preview.lowStock];

        if (rows.length === 0 && !overrideEmail) {
            return { ok: true, skipped: true, reason: 'Sin insumos bajo mínimo para comprar mañana' };
        }

        const subject = `Compras para mañana (${rows.length} insumo${rows.length === 1 ? '' : 's'}) — Lo Más Rico`;
        const html = this.buildEmailHtml({
            title: 'Lista de compras para mañana',
            subtitle: rows.length
                ? `Resumen automático de cierre: ${preview.outOfStock.length} agotados y ${preview.lowStock.length} en mínimo.`
                : 'Todo el inventario controlado está sobre el mínimo.',
            rows,
            isSample: false,
        });

        const res = await this.deliverEmail('DAILY_BUY_LIST', recipient, subject, html, rows.length);
        void this.telegram?.notifyDailyBuyList(preview);
        if (res.ok) {
            await (this.prisma as any).inventoryAlertSettings.update({
                where: { id: 'default' },
                data: { lastDailySentAt: new Date() },
            });
        }
        return res;
    }

    /**
     * Verifica si algún insumo descontado quedó bajo mínimo y envía alerta inmediata (cooldown 12h por ítem).
     */
    async notifyLowStockIfNeeded(itemIds: string[]) {
        if (!itemIds.length) return;
        const settings = await this.getSettings();
        if (!settings.lowStockEnabled) return;

        const twelveHoursAgo = new Date(Date.now() - 12 * 3600_000);
        const candidates = await (this.prisma as any).inventoryItem.findMany({
            where: {
                id: { in: itemIds },
                isActive: true,
                ...(settings.onlyTrackedItems ? { trackStock: true } : {}),
                minStockThreshold: { gt: 0 },
            },
        });

        const triggered: BuySuggestionItem[] = [];
        for (const item of candidates) {
            const stock = Number(item.currentStock) || 0;
            const min = Number(item.minStockThreshold) || 0;
            if (stock > min) continue;
            if (item.lastLowStockAlertAt && new Date(item.lastLowStockAlertAt) > twelveHoursAgo) continue;

            const target = Number(item.targetStock) > min ? Number(item.targetStock) : min * 2;
            const suggestedBuy = Math.max(0, Math.round((target - Math.max(0, stock)) * 100) / 100);
            triggered.push({
                id: item.id,
                name: item.name,
                category: item.category || 'GENERAL',
                unit: item.unit,
                currentStock: stock,
                minStockThreshold: min,
                targetStock: target,
                suggestedBuy,
                estimatedCost: Math.round(suggestedBuy * (Number(item.costPerUnit) || 0)),
                supplier: item.supplier || '',
                trackStock: item.trackStock === true,
                status: stock <= 0 ? 'OUT' : 'LOW',
            });
        }

        if (!triggered.length) return;

        const subject = `Alerta de bajo stock (${triggered.map((t) => t.name).slice(0, 3).join(', ')}) — Lo Más Rico`;
        const html = this.buildEmailHtml({
            title: 'Alerta de Bajo Stock',
            subtitle: 'Estos insumos bajaron de su stock mínimo configurado durante el servicio:',
            rows: triggered,
            isSample: false,
        });

        const res = await this.deliverEmail('LOW_STOCK', settings.recipientEmail, subject, html, triggered.length);
        void this.telegram?.notifyLowStock(triggered);
        if (res.ok) {
            await (this.prisma as any).inventoryItem.updateMany({
                where: { id: { in: triggered.map((t) => t.id) } },
                data: { lastLowStockAlertAt: new Date() },
            });
        }
    }

    async getLogs(limit = 30) {
        return (this.prisma as any).inventoryAlertLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: Math.min(100, Math.max(1, limit)),
        });
    }

    private async deliverEmail(type: string, recipient: string, subject: string, html: string, itemsCount: number) {
        try {
            await this.brevo.sendTransactional(recipient, 'Dueño Lo Más Rico', subject, html);
            await (this.prisma as any).inventoryAlertLog.create({
                data: { type, recipient, subject, itemsCount, status: 'SENT' },
            }).catch((e: any) => this.logger.warn(`Log write warning: ${e?.message}`));
            this.logger.log(`Correo ${type} enviado a ${recipient} (${itemsCount} ítems)`);
            return { ok: true, recipient, subject, itemsCount };
        } catch (err: any) {
            const errorMsg = String(err?.message || err);
            await (this.prisma as any).inventoryAlertLog.create({
                data: { type, recipient, subject, itemsCount, status: 'FAILED', error: errorMsg.slice(0, 500) },
            }).catch((e: any) => this.logger.warn(`Log write warning: ${e?.message}`));
            this.logger.error(`Error enviando correo ${type} a ${recipient}: ${errorMsg}`);
            return { ok: false, recipient, subject, error: errorMsg };
        }
    }

    private async scheduleNextDaily() {
        if (this.timer) clearTimeout(this.timer);
        const settings = await this.getSettings();
        if (!settings.dailySummaryEnabled) return;

        const now = new Date();
        const chileNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/Santiago' }));
        const next = new Date(chileNow);
        next.setHours(settings.dailySummaryHour ?? 21, settings.dailySummaryMinute ?? 30, 0, 0);
        if (chileNow.getTime() >= next.getTime()) {
            next.setDate(next.getDate() + 1);
        }

        const ms = Math.max(60_000, next.getTime() - chileNow.getTime());
        this.timer = setTimeout(async () => {
            try {
                await this.sendDailyBuyList();
            } finally {
                void this.scheduleNextDaily();
            }
        }, ms);
    }

    private buildEmailHtml(opts: { title: string; subtitle: string; rows: BuySuggestionItem[]; isSample: boolean }) {
        const totalEst = opts.rows.reduce((s, r) => s + r.estimatedCost, 0);
        const rowsHtml = opts.rows.length
            ? opts.rows
                  .map(
                      (r) => `
          <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #f1f5f9;font-weight:700;color:#0f172a;">
              ${escapeHtml(r.name)}
              ${r.supplier ? `<div style="font-size:11px;color:#64748b;font-weight:400;">Proveedor: ${escapeHtml(r.supplier)}</div>` : ''}
            </td>
            <td style="padding:10px 8px;border-bottom:1px solid #f1f5f9;text-align:center;">
              <span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:800;${
                  r.status === 'OUT' ? 'background:#fee2e2;color:#b91c1c;' : 'background:#ffedd5;color:#c2410c;'
              }">
                ${r.currentStock} ${escapeHtml(r.unit)}
              </span>
            </td>
            <td style="padding:10px 8px;border-bottom:1px solid #f1f5f9;text-align:center;color:#475569;font-size:12px;">
              ${r.minStockThreshold} ${escapeHtml(r.unit)}
            </td>
            <td style="padding:10px 12px;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:800;color:#f2642e;">
              +${r.suggestedBuy} ${escapeHtml(r.unit)}
              ${r.estimatedCost > 0 ? `<div style="font-size:11px;color:#64748b;font-weight:600;">~$${r.estimatedCost.toLocaleString('es-CL')}</div>` : ''}
            </td>
          </tr>`,
                  )
                  .join('')
            : `<tr><td colspan="4" style="padding:18px;text-align:center;color:#64748b;">Todo el inventario está sobre el mínimo.</td></tr>`;

        return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8" /><title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:24px;overflow:hidden;border:1px solid #e2e8f0;">
        <tr><td style="padding:28px 28px 14px 28px;text-align:center;background:#0f172a;color:#ffffff;">
          <img src="${logoSrc()}" width="64" alt="Lo Más Rico" style="display:block;margin:0 auto 12px auto;" />
          <p style="margin:0 0 6px 0;color:#fb923c;font-size:10px;font-weight:800;letter-spacing:0.25em;text-transform:uppercase;">Bodega e Inventario</p>
          <h1 style="margin:0;font-size:22px;font-weight:900;font-style:italic;text-transform:uppercase;">${escapeHtml(opts.title)}</h1>
        </td></tr>
        <tr><td style="padding:22px 28px;">
          <p style="margin:0 0 18px 0;color:#334155;font-size:14px;line-height:1.5;">${escapeHtml(opts.subtitle)}</p>
          <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;font-size:13px;">
            <thead>
              <tr style="background:#f8fafc;color:#475569;font-size:11px;text-transform:uppercase;">
                <th align="left" style="padding:10px 12px;">Insumo</th>
                <th align="center" style="padding:10px 8px;">Stock</th>
                <th align="center" style="padding:10px 8px;">Mínimo</th>
                <th align="right" style="padding:10px 12px;">Comprar</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          ${
              totalEst > 0
                  ? `<p style="margin:16px 0 0 0;text-align:right;font-size:14px;font-weight:800;color:#0f172a;">Costo estimado reposición: <span style="color:#f2642e;">$${totalEst.toLocaleString('es-CL')}</span></p>`
                  : ''
          }
          ${
              opts.isSample
                  ? `<p style="margin:16px 0 0 0;padding:12px;background:#fff7ed;border-radius:10px;color:#9a3412;font-size:12px;">Nota: Correo de prueba enviado desde el nuevo módulo de Inventario (entorno local).</p>`
                  : ''
          }
        </td></tr>
        <tr><td style="padding:14px 28px 22px 28px;text-align:center;color:#94a3b8;font-size:11px;">
          Lo Más Rico · Sistema de Bodega y Reposición
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
    }
}

function escapeHtml(s: string) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
