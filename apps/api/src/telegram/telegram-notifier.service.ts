import { Injectable, Logger } from '@nestjs/common';
import {
    escapeHtml,
    formatChileTime,
    formatClp,
    paymentMethodLabel,
} from './telegram-time';

export type TelegramTopicKey = 'caja' | 'compras' | 'ops';

export interface TelegramSendOptions {
    chatId?: string;
    topic?: TelegramTopicKey;
    threadId?: number;
    replyMarkup?: Record<string, unknown>;
    disablePreview?: boolean;
}

export interface TelegramBotCommandDef {
    command: string;
    description: string;
}

@Injectable()
export class TelegramNotifierService {
    private readonly logger = new Logger('TelegramNotifier');

    get token(): string {
        return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    }

    get adminChatId(): string {
        return (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
    }

    get webhookSecret(): string {
        return (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    }

    get cashDiffAlertThreshold(): number {
        const raw = Number(process.env.TELEGRAM_CASH_DIFF_ALERT);
        return Number.isFinite(raw) && raw >= 0 ? raw : 5000;
    }

    isBotConfigured(): boolean {
        return Boolean(this.token);
    }

    isReady(): boolean {
        return Boolean(this.token && this.adminChatId);
    }

    resolveTopicThreadId(topic?: TelegramTopicKey): number | undefined {
        if (!topic) return undefined;
        const envMap: Record<TelegramTopicKey, string | undefined> = {
            caja: process.env.TELEGRAM_TOPIC_CAJA,
            compras: process.env.TELEGRAM_TOPIC_COMPRAS,
            ops: process.env.TELEGRAM_TOPIC_OPS,
        };
        const raw = Number((envMap[topic] || '').trim());
        return Number.isInteger(raw) && raw > 0 ? raw : undefined;
    }

    private async callApi<T = any>(method: string, payload: Record<string, unknown>): Promise<T | null> {
        if (!this.token) return null;
        const url = `https://api.telegram.org/bot${this.token}/${method}`;
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(10_000),
            });
            const data = (await res.json().catch(() => null)) as any;
            if (!res.ok || !data?.ok) {
                const desc = String(data?.description || 'sin detalle');
                if (method === 'editMessageText' && desc.includes('message is not modified')) {
                    return null;
                }
                this.logger.warn(`Telegram ${method} falló (${res.status}): ${desc}`);
                return null;
            }
            return data.result as T;
        } catch (err: any) {
            this.logger.warn(`Telegram ${method} error red: ${err?.message || err}`);
            return null;
        }
    }

    async sendMessage(text: string, opts: TelegramSendOptions = {}) {
        const chatId = opts.chatId || this.adminChatId;
        if (!this.token || !chatId) return null;

        const threadId = opts.threadId ?? this.resolveTopicThreadId(opts.topic);
        const body: Record<string, unknown> = {
            chat_id: chatId,
            text: text.slice(0, 4050),
            parse_mode: 'HTML',
            disable_web_page_preview: opts.disablePreview ?? true,
        };
        if (threadId) body.message_thread_id = threadId;
        if (opts.replyMarkup) body.reply_markup = opts.replyMarkup;

        return this.callApi('sendMessage', body);
    }

    async editMessageText(
        chatId: string | number,
        messageId: number,
        text: string,
        replyMarkup?: Record<string, unknown>,
    ) {
        const body: Record<string, unknown> = {
            chat_id: String(chatId),
            message_id: messageId,
            text: text.slice(0, 4050),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
        };
        if (replyMarkup) body.reply_markup = replyMarkup;
        return this.callApi('editMessageText', body);
    }

    async answerCallbackQuery(callbackQueryId: string, text?: string) {
        const body: Record<string, unknown> = { callback_query_id: callbackQueryId };
        if (text) body.text = text.slice(0, 190);
        return this.callApi('answerCallbackQuery', body);
    }

    async setMyCommands(commands: TelegramBotCommandDef[]) {
        return this.callApi('setMyCommands', { commands });
    }

    async setWebhook(url: string, secretToken?: string) {
        const body: Record<string, unknown> = {
            url,
            allowed_updates: ['message', 'callback_query'],
        };
        if (secretToken) body.secret_token = secretToken;
        return this.callApi('setWebhook', body);
    }

    async getMe() {
        return this.callApi<{ id: number; username?: string; first_name?: string }>('getMe', {});
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // NOTIFICACIONES AUTOMÁTICAS (fire-and-forget, nunca lanzan error al caller)
    // ─────────────────────────────────────────────────────────────────────────────

    async notifyShiftClosed(shift: any, summary: any) {
        if (!this.isReady()) return;
        try {
            const cashierName = escapeHtml(shift?.cashier?.name || 'Cajera');
            const openTime = shift?.openingTime ? formatChileTime(shift.openingTime) : '--:--';
            const closeTime = shift?.closingTime ? formatChileTime(shift.closingTime) : formatChileTime(new Date());
            const counted = Number(shift?.endAmount || 0);
            const expected = Number(summary?.expectedCash ?? shift?.systemAmount ?? 0);
            const diff = counted - expected;
            const byMethod: Record<string, number> = summary?.byMethod || {};
            const totalSales = Object.values(byMethod).reduce((a, b) => a + (Number(b) || 0), 0);
            const salesCount = Number(summary?.salesCount || 0);

            const methodLines = Object.entries(byMethod)
                .filter(([, amt]) => Number(amt) !== 0)
                .sort((a, b) => Number(b[1]) - Number(a[1]))
                .map(([method, amt]) => {
                    if (method === 'CASH' && Number(summary?.adminCashTotal || 0) > 0) {
                        return `• ${paymentMethodLabel(method)}: <b>${formatClp(amt)}</b> (cajera ${formatClp(summary.cashierOwnCash)} · admin ${formatClp(summary.adminCashTotal)})`;
                    }
                    return `• ${paymentMethodLabel(method)}: <b>${formatClp(amt)}</b>`;
                });

            const withdrawals = Number(summary?.withdrawals || 0);
            const expenses = Number(summary?.expenses || 0);
            const refunds = Number(summary?.refunds || 0);
            const tipsTotal = Number(summary?.tipsTotal || 0);

            const isZeroMistake = counted === 0 && expected > 0;
            const isAlertDiff = isZeroMistake || Math.abs(diff) >= this.cashDiffAlertThreshold;
            const diffIcon = diff === 0 ? '✅' : isAlertDiff ? '🚨' : '⚠️';
            const diffText =
                diff === 0
                    ? 'Cuadrada ($0)'
                    : diff > 0
                      ? `Sobrante +${formatClp(diff)}`
                      : `Faltante ${formatClp(diff)}`;

            const lines: string[] = [
                `🧾 <b>CIERRE DE CAJA</b>`,
                `👤 <b>${cashierName}</b> · ${openTime} → ${closeTime}`,
                `📦 Ventas: <b>${salesCount}</b> · Total: <b>${formatClp(totalSales)}</b>`,
                '',
                `💳 <b>Por medio de pago:</b>`,
                ...(methodLines.length ? methodLines : ['• Sin ventas registradas']),
                '',
                `💵 <b>Cuadre de cajón (efectivo):</b>`,
                `• Apertura: ${formatClp(summary?.startAmount ?? shift?.startAmount ?? 0)}`,
            ];

            if (withdrawals > 0) lines.push(`• Retiros: -${formatClp(withdrawals)}`);
            if (expenses > 0) lines.push(`• Gastos: -${formatClp(expenses)}`);
            if (refunds > 0) lines.push(`• Devoluciones: -${formatClp(refunds)}`);
            if (tipsTotal > 0) lines.push(`• Propinas: ${formatClp(tipsTotal)}`);

            lines.push(
                `• Esperado: <b>${formatClp(expected)}</b>`,
                `• Contado: <b>${formatClp(counted)}</b>`,
                `${diffIcon} <b>${diffText}</b>${isZeroMistake ? ' (cerrado en $0)' : ''}`,
            );

            if (shift?.note) {
                lines.push(`📝 Nota: <i>${escapeHtml(shift.note)}</i>`);
            }

            await this.sendMessage(lines.join('\n'), { topic: 'caja' });
        } catch (err: any) {
            this.logger.warn(`notifyShiftClosed error: ${err?.message || err}`);
        }
    }

    async notifyCashMovement(payload: {
        type: 'EXPENSE' | 'WITHDRAWAL';
        amount: number;
        description: string;
        actorName?: string | null;
    }) {
        if (!this.isReady()) return;
        try {
            const isWithdrawal = payload.type === 'WITHDRAWAL';
            const title = isWithdrawal ? '💸 RETIRO DE CAJA' : '🧾 GASTO DE CAJA';
            const lines = [
                `<b>${title}</b>`,
                `• Monto: <b>${formatClp(payload.amount)}</b>`,
                `• Motivo: ${escapeHtml(payload.description)}`,
            ];
            if (payload.actorName) {
                lines.push(`• Registrado por: ${escapeHtml(payload.actorName)}`);
            }
            lines.push(`• Hora: ${formatChileTime(new Date())}`);
            await this.sendMessage(lines.join('\n'), { topic: 'caja' });
        } catch (err: any) {
            this.logger.warn(`notifyCashMovement error: ${err?.message || err}`);
        }
    }

    async notifyOrderVoid(payload: {
        kind: 'ORDER_CANCEL' | 'ITEM_VOID' | 'BATCH_CANCEL';
        saleCode?: string | null;
        amount: number;
        reason?: string | null;
        approverName?: string | null;
        paid?: boolean;
        paymentMethod?: string | null;
        items?: Array<{ name: string; quantity: number }>;
    }) {
        if (!this.isReady()) return;
        try {
            const titleMap = {
                ORDER_CANCEL: '🚫 PEDIDO ANULADO',
                ITEM_VOID: '✂️ ÍTEMS QUITADOS / DEVOLUCIÓN',
                BATCH_CANCEL: '✂️ TANDA DE MESA ANULADA',
            };
            const rawCode = String(payload.saleCode || '').trim();
            const code = rawCode ? escapeHtml(rawCode.startsWith('#') ? rawCode : `#${rawCode}`) : 'Sin código';
            const lines = [
                `<b>${titleMap[payload.kind]}</b> (${code})`,
                `• Monto: <b>${formatClp(payload.amount)}</b>${payload.paid ? ` · Pagado (${paymentMethodLabel(payload.paymentMethod)})` : ' · Sin cobrar'}`,
            ];
            if (payload.items?.length) {
                const preview = payload.items
                    .slice(0, 4)
                    .map((i) => `${i.quantity}x ${escapeHtml(i.name)}`)
                    .join(', ');
                const extra = payload.items.length > 4 ? ` (+${payload.items.length - 4})` : '';
                lines.push(`• Detalle: ${preview}${extra}`);
            }
            if (payload.reason) lines.push(`• Motivo: <i>${escapeHtml(payload.reason)}</i>`);
            if (payload.approverName) lines.push(`• Autorizó: ${escapeHtml(payload.approverName)}`);
            lines.push(`• Hora: ${formatChileTime(new Date())}`);
            await this.sendMessage(lines.join('\n'), { topic: 'ops' });
        } catch (err: any) {
            this.logger.warn(`notifyOrderVoid error: ${err?.message || err}`);
        }
    }

    async notifyStoreSettingsChanged(payload: {
        prevOrdersEnabled?: boolean;
        prevDeliveryEnabled?: boolean;
        prevHours?: string | null;
        webOrdersEnabled: boolean;
        webDeliveryEnabled: boolean;
        webHours?: string | null;
        updatedBy?: string | null;
    }) {
        if (!this.isReady()) return;
        try {
            const changes: string[] = [];

            if (
                payload.prevOrdersEnabled !== undefined &&
                payload.prevOrdersEnabled !== payload.webOrdersEnabled
            ) {
                changes.push(
                    `• Pedidos web: ${payload.webOrdersEnabled ? '🟢 ACTIVADOS' : '🔴 CERRADOS'}`,
                );
            }

            if (
                payload.prevDeliveryEnabled !== undefined &&
                payload.prevDeliveryEnabled !== payload.webDeliveryEnabled
            ) {
                changes.push(
                    `• Delivery web: ${payload.webDeliveryEnabled ? '🟢 ACTIVADO' : '🟡 PAUSADO (solo retiro)'}`,
                );
            }

            if ((payload.prevHours || '') !== (payload.webHours || '')) {
                const dayDiffs = diffScheduleStrings(payload.prevHours, payload.webHours);
                if (dayDiffs.length) {
                    changes.push(...dayDiffs.map((d) => `• ${d}`));
                } else {
                    changes.push(`• Horario actualizado`);
                }
            }

            // Si no hubo cambios reales (ej. doble clic en Guardar), no spamear
            if (
                payload.prevOrdersEnabled !== undefined &&
                changes.length === 0
            ) {
                return;
            }

            const who = payload.updatedBy ? ` por <b>${escapeHtml(payload.updatedBy)}</b>` : '';
            const lines = [
                `🌐 <b>CAMBIO EN TIENDA WEB</b>${who}`,
                '',
                ...(changes.length
                    ? changes
                    : [
                          `• Pedidos web: ${payload.webOrdersEnabled ? '🟢 Activos' : '🔴 Cerrados'}`,
                          `• Delivery web: ${payload.webDeliveryEnabled ? '🟢 Activo' : '🟡 Pausado'}`,
                      ]),
                '',
                `📌 <b>Estado actual:</b> Web ${payload.webOrdersEnabled ? '🟢' : '🔴'} · Delivery ${payload.webDeliveryEnabled ? '🟢' : '🟡'}`,
            ];

            await this.sendMessage(lines.join('\n'), { topic: 'ops' });
        } catch (err: any) {
            this.logger.warn(`notifyStoreSettingsChanged error: ${err?.message || err}`);
        }
    }

    async notifyLowStock(
        items: Array<{
            name: string;
            unit: string;
            currentStock: number;
            minStockThreshold: number;
            suggestedBuy: number;
            supplier?: string;
            status: 'OUT' | 'LOW';
        }>,
    ) {
        if (!this.isReady() || !items.length) return;
        try {
            const lines = [
                `📉 <b>ALERTA DE BAJO STOCK</b>`,
                ...items.slice(0, 15).map((i) => {
                    const badge = i.status === 'OUT' ? '🔴' : '🟠';
                    const sup = i.supplier ? ` (${escapeHtml(i.supplier)})` : '';
                    return `${badge} <b>${escapeHtml(i.name)}</b>${sup}: queda <b>${i.currentStock} ${escapeHtml(i.unit)}</b> (mín ${i.minStockThreshold}) → comprar +${i.suggestedBuy}`;
                }),
            ];
            if (items.length > 15) {
                lines.push(`<i>...y ${items.length - 15} insumos más. Usa /bajo para ver todo.</i>`);
            }
            await this.sendMessage(lines.join('\n'), { topic: 'compras' });
        } catch (err: any) {
            this.logger.warn(`notifyLowStock error: ${err?.message || err}`);
        }
    }

    async notifyDailyBuyList(preview: {
        outOfStock: Array<{
            name: string;
            unit: string;
            currentStock: number;
            suggestedBuy: number;
            estimatedCost: number;
            supplier?: string;
        }>;
        lowStock: Array<{
            name: string;
            unit: string;
            currentStock: number;
            suggestedBuy: number;
            estimatedCost: number;
            supplier?: string;
        }>;
        totalEstimatedCost: number;
    }) {
        if (!this.isReady()) return;
        const rows = [...preview.outOfStock, ...preview.lowStock];
        if (!rows.length) return;
        try {
            const bySupplier = new Map<string, typeof rows>();
            for (const r of rows) {
                const sup = r.supplier?.trim() || 'Sin proveedor';
                const list = bySupplier.get(sup) || [];
                list.push(r);
                bySupplier.set(sup, list);
            }

            const lines = [
                `🛒 <b>REPOSICIÓN SUGERIDA PARA MAÑANA</b>`,
                `🔴 Agotados: <b>${preview.outOfStock.length}</b> · 🟠 Bajo mínimo: <b>${preview.lowStock.length}</b>`,
                '',
            ];

            for (const [sup, items] of bySupplier) {
                lines.push(`<b>📦 ${escapeHtml(sup)}</b>`);
                for (const i of items.slice(0, 12)) {
                    const cost = i.estimatedCost > 0 ? ` (~${formatClp(i.estimatedCost)})` : '';
                    lines.push(`• ${escapeHtml(i.name)}: +${i.suggestedBuy} ${escapeHtml(i.unit)}${cost}`);
                }
                lines.push('');
            }

            if (preview.totalEstimatedCost > 0) {
                lines.push(`💰 Costo estimado total: <b>${formatClp(preview.totalEstimatedCost)}</b>`);
            }

            await this.sendMessage(lines.join('\n').trim(), { topic: 'compras' });
        } catch (err: any) {
            this.logger.warn(`notifyDailyBuyList error: ${err?.message || err}`);
        }
    }

    async notifyPedidosYaEvent(payload: {
        kind: 'PIN' | 'CANCELLED' | 'PICKED_UP';
        saleCode: string;
        customerName?: string | null;
        customerPhone?: string | null;
        pin?: string | null;
        confirmationCode?: string | null;
        shareLink?: string | null;
        cancelReason?: string | null;
        riderName?: string | null;
    }) {
        if (!this.isReady()) return;
        try {
            const code = escapeHtml(payload.saleCode || 'Pedido');
            const customer = escapeHtml(payload.customerName || 'Cliente');
            const phone = payload.customerPhone ? ` (${escapeHtml(payload.customerPhone)})` : '';

            if (payload.kind === 'PIN' && payload.pin) {
                const lines = [
                    `🔐 <b>PIN DE ENTREGA PEDIDOSYA — ${code}</b>`,
                    `👤 ${customer}${phone}`,
                    `🔢 PIN (4 dígitos): <b><code>${escapeHtml(payload.pin)}</code></b>`,
                ];
                if (payload.confirmationCode) {
                    lines.push(`🆔 Código PedidosYa: <code>${escapeHtml(payload.confirmationCode)}</code>`);
                }
                if (payload.shareLink) {
                    lines.push(`📍 <a href="${escapeHtml(payload.shareLink)}">Ver mapa en vivo</a>`);
                }
                await this.sendMessage(lines.join('\n'), { topic: 'ops' });
                return;
            }

            if (payload.kind === 'CANCELLED') {
                const lines = [
                    `🚨 <b>PEDIDOSYA CANCELÓ REPARTIDOR — ${code}</b>`,
                    `👤 ${customer}${phone}`,
                ];
                if (payload.cancelReason) {
                    lines.push(`• Motivo: <i>${escapeHtml(payload.cancelReason)}</i>`);
                }
                if (payload.confirmationCode) {
                    lines.push(`• Código PedidosYa: <code>${escapeHtml(payload.confirmationCode)}</code>`);
                }
                lines.push(`⚠️ Revisa Reparto para pedir otra moto o asignar repartidor propio.`);
                await this.sendMessage(lines.join('\n'), { topic: 'ops' });
                return;
            }

            if (payload.kind === 'PICKED_UP') {
                const lines = [
                    `🛵 <b>PEDIDO RETIRADO POR PEDIDOSYA — ${code}</b>`,
                    `👤 ${customer}${phone}`,
                ];
                if (payload.riderName) lines.push(`• Repartidor: <b>${escapeHtml(payload.riderName)}</b>`);
                if (payload.confirmationCode) lines.push(`• Código PedidosYa: <code>${escapeHtml(payload.confirmationCode)}</code>`);
                if (payload.shareLink) lines.push(`📍 <a href="${escapeHtml(payload.shareLink)}">Ver mapa en vivo</a>`);
                await this.sendMessage(lines.join('\n'), { topic: 'ops' });
            }
        } catch (err: any) {
            this.logger.warn(`notifyPedidosYaEvent error: ${err?.message || err}`);
        }
    }
}

const DAY_LABELS: Record<number, string> = {
    1: 'Lunes',
    2: 'Martes',
    3: 'Miércoles',
    4: 'Jueves',
    5: 'Viernes',
    6: 'Sábado',
    0: 'Domingo',
};
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function parseScheduleMap(raw?: string | null): Map<number, string> | null {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (!s.includes(';')) {
        // Horario único para todos los días (ej. "11:30-22:00")
        const map = new Map<number, string>();
        for (const d of DAY_ORDER) map.set(d, s);
        return map;
    }
    const map = new Map<number, string>();
    for (const part of s.split(';')) {
        const m = /^(\d):(.+)$/.exec(part.trim());
        if (!m) continue;
        const day = Number(m[1]);
        const val = m[2].trim().toLowerCase() === 'closed' ? 'Cerrado' : m[2].trim();
        map.set(day, val);
    }
    return map.size ? map : null;
}

function diffScheduleStrings(prevRaw?: string | null, nextRaw?: string | null): string[] {
    const prev = parseScheduleMap(prevRaw);
    const next = parseScheduleMap(nextRaw);
    if (!next) return ['Horario vuelto al valor por defecto'];

    const diffs: string[] = [];
    for (const d of DAY_ORDER) {
        const before = prev?.get(d);
        const after = next.get(d) || 'Cerrado';
        if (before === after) continue;
        const label = DAY_LABELS[d];
        if (before) {
            diffs.push(`<b>${label}:</b> ${escapeHtml(before)} → <b>${escapeHtml(after)}</b>`);
        } else {
            diffs.push(`<b>${label}:</b> <b>${escapeHtml(after)}</b>`);
        }
    }
    return diffs;
}
