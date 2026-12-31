import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service';
import { InventoryAlertsService } from '../inventory-v2/inventory-alerts.service';
import { ShiftsService } from '../shifts/shifts.service';
import { StoreSettingsService } from '../store-settings/store-settings.service';
import { TelegramBotCommandDef, TelegramNotifierService } from './telegram-notifier.service';
import { TelegramOrdersService } from './telegram-orders.service';
import { TelegramStoreService } from './telegram-store.service';
import {
    channelLabel,
    escapeHtml,
    formatChileDateTime,
    formatChileTime,
    formatClp,
    getChileDayBounds,
    getChileParts,
    parseReminderInput,
    paymentMethodLabel,
    WEEKDAY_NAMES_ES,
} from './telegram-time';

const BOT_COMMANDS: TelegramBotCommandDef[] = [
    { command: 'pedidos', description: 'Pedidos de hoy (programados, cocina, reparto, entregados)' },
    { command: 'pedido', description: 'Buscar pedido por código, nombre o teléfono + repartidor' },
    { command: 'reparto', description: 'Deliveries activos y estado en vivo del repartidor' },
    { command: 'hoy', description: 'Ventas del día (Web, POS, Salón y top platos)' },
    { command: 'caja', description: 'Turno abierto y efectivo esperado en cajón' },
    { command: 'cierre', description: 'Último cierre de caja y diferencia' },
    { command: 'falta', description: 'Anotar algo en la lista de compras' },
    { command: 'compras', description: 'Ver lista de compras y tachar lo comprado' },
    { command: 'recordar', description: 'Crear recordatorio (ej: lunes 08:30 pedir salmón)' },
    { command: 'recordatorios', description: 'Ver o borrar recordatorios activos' },
    { command: 'stock', description: 'Consultar stock de un insumo' },
    { command: 'bajo', description: 'Insumos agotados o bajo mínimo' },
    { command: 'tienda', description: 'Estado de lomasrico.cl (pausar delivery/web)' },
    { command: 'web', description: 'Chequeo rápido pedidos web (pagados sin cocina)' },
    { command: 'mesas', description: 'Mesas abiertas actualmente en salón' },
    { command: 'ayuda', description: 'Ver todos los comandos y ejemplos' },
];

@Injectable()
export class TelegramBotService implements OnModuleInit {
    private readonly logger = new Logger('TelegramBot');
    private tickRunning = false;

    constructor(
        private readonly prisma: PrismaService,
        private readonly notifier: TelegramNotifierService,
        private readonly store: TelegramStoreService,
        private readonly orders: TelegramOrdersService,
        private readonly shifts: ShiftsService,
        private readonly inventoryAlerts: InventoryAlertsService,
        private readonly storeSettings: StoreSettingsService,
    ) {}

    async onModuleInit() {
        if (!this.notifier.isBotConfigured()) {
            this.logger.log('⏸️ Telegram bot sin configurar (falta TELEGRAM_BOT_TOKEN)');
            return;
        }

        // Registro no bloqueante de menú de comandos y webhook (solo producción o URL explícita)
        void this.bootstrapTelegram();
    }

    private async bootstrapTelegram() {
        try {
            const me = await this.notifier.getMe();
            if (me?.username) {
                this.logger.log(`🤖 Telegram conectado como @${me.username}`);
            }

            await this.notifier.setMyCommands(BOT_COMMANDS);

            if (process.env.TELEGRAM_WEBHOOK_ENABLED === 'false') return;
            const explicitUrl = (process.env.TELEGRAM_WEBHOOK_URL || '').trim();
            const isRenderProd = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';
            const webhookUrl = explicitUrl || (isRenderProd ? 'https://api.lomasrico.cl/telegram/webhook' : '');

            if (webhookUrl) {
                const ok = await this.notifier.setWebhook(webhookUrl, this.notifier.webhookSecret || undefined);
                if (ok) {
                    this.logger.log(`🔗 Webhook Telegram registrado en ${webhookUrl}`);
                }
            } else {
                this.logger.log('ℹ️ Entorno local detectado: webhook de producción no se sobreescribe.');
            }
        } catch (err: any) {
            this.logger.warn(`bootstrapTelegram warning: ${err?.message || err}`);
        }
    }

    getStatus() {
        return {
            botConfigured: this.notifier.isBotConfigured(),
            adminChatConfigured: Boolean(this.notifier.adminChatId),
            webhookSecretConfigured: Boolean(this.notifier.webhookSecret),
            topics: {
                caja: Boolean(this.notifier.resolveTopicThreadId('caja')),
                compras: Boolean(this.notifier.resolveTopicThreadId('compras')),
                ops: Boolean(this.notifier.resolveTopicThreadId('ops')),
            },
            morningBuyTime: this.getCronClock('TELEGRAM_MORNING_BUY_HOUR', 8, 30),
            nightlySummaryTime: this.getCronClock('TELEGRAM_NIGHTLY_SUMMARY_HOUR', 22, 30),
            cashDiffAlertThreshold: this.notifier.cashDiffAlertThreshold,
        };
    }

    private getCronClock(envName: string, defaultHour: number, defaultMinute: number) {
        const raw = (process.env[envName] || '').trim();
        const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
        if (!m) return { hour: defaultHour, minute: defaultMinute };
        const h = Number(m[1]);
        const min = Number(m[2]);
        if (h < 0 || h > 23 || min < 0 || min > 59) return { hour: defaultHour, minute: defaultMinute };
        return { hour: h, minute: min };
    }

    private senderName(from: any): string {
        const full = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim();
        return full || from?.username || 'Admin';
    }

    private isAuthorizedChat(chatId: string | number | undefined): boolean {
        const expected = this.notifier.adminChatId;
        if (!expected || chatId === undefined || chatId === null) return false;
        return String(chatId).trim() === expected;
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // ENTRADA WEBHOOK (mensajes con /comando y botones inline)
    // ─────────────────────────────────────────────────────────────────────────────

    async handleUpdate(update: any) {
        if (!update || typeof update !== 'object') return;

        if (update.callback_query) {
            await this.handleCallback(update.callback_query);
            return;
        }

        const msg = update.message;
        if (!msg || typeof msg.text !== 'string') return;

        const text = msg.text.trim();
        if (!text.startsWith('/')) return;

        const match = /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]+))?$/i.exec(text);
        if (!match) return;
        const cmd = `/${match[1].toLowerCase()}`;
        const args = (match[2] || '').trim();
        const chatId = String(msg.chat?.id ?? '');
        const threadId = typeof msg.message_thread_id === 'number' ? msg.message_thread_id : undefined;
        const who = this.senderName(msg.from);

        // Helper /id: funciona sin auth SOLO mientras aún no se configura TELEGRAM_ADMIN_CHAT_ID
        if (cmd === '/id') {
            if (this.notifier.adminChatId && !this.isAuthorizedChat(chatId)) return;
            const lines = [
                `🆔 <b>Datos de este chat</b>`,
                `• <code>TELEGRAM_ADMIN_CHAT_ID</code>: <code>${escapeHtml(chatId)}</code>`,
            ];
            if (threadId) {
                lines.push(`• ID de este Tema (Topic): <code>${threadId}</code>`);
            }
            if (!this.notifier.adminChatId) {
                lines.push('', `Copia el Chat ID y pégalo en Render como variable <code>TELEGRAM_ADMIN_CHAT_ID</code>.`);
            }
            await this.notifier.sendMessage(lines.join('\n'), { chatId, threadId });
            return;
        }

        // Resto de comandos: estrictamente solo en el grupo de admins configurado
        if (!this.isAuthorizedChat(chatId)) return;

        const replyOpts = { chatId, threadId };

        switch (cmd) {
            case '/start':
            case '/ayuda':
            case '/help':
                await this.notifier.sendMessage(this.buildHelpMessage(), replyOpts);
                return;
            case '/pedidos': {
                const view = await this.orders.buildTodayOrdersView();
                await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
                return;
            }
            case '/pedido':
            case '/p': {
                const view = await this.orders.searchOrderView(args);
                await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
                return;
            }
            case '/reparto': {
                const view = await this.orders.buildActiveDeliveriesView();
                await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
                return;
            }
            case '/hoy':
                await this.notifier.sendMessage(await this.buildTodayReport(), replyOpts);
                return;
            case '/caja':
                await this.notifier.sendMessage(await this.buildOpenCashReport(), replyOpts);
                return;
            case '/cierre':
            case '/ultimocierre':
                await this.notifier.sendMessage(await this.buildLastCloseReport(), replyOpts);
                return;
            case '/falta':
            case '/agregar':
                await this.handleAddBuyItem(args, who, replyOpts);
                return;
            case '/compras':
                await this.sendBuyList(replyOpts);
                return;
            case '/recordar':
                await this.handleAddReminder(args, who, replyOpts);
                return;
            case '/recordatorios':
                await this.sendRemindersList(replyOpts);
                return;
            case '/stock':
                await this.notifier.sendMessage(await this.buildStockSearch(args), replyOpts);
                return;
            case '/bajo':
                await this.notifier.sendMessage(await this.buildLowStockReport(), replyOpts);
                return;
            case '/tienda':
                await this.sendStoreStatus(replyOpts);
                return;
            case '/web':
                await this.notifier.sendMessage(await this.buildWebOpsCheck(), replyOpts);
                return;
            case '/mesas':
                await this.notifier.sendMessage(await this.buildOpenTablesReport(), replyOpts);
                return;
            default:
                return;
        }
    }

    private async handleCallback(cb: any) {
        const cbId = String(cb.id || '');
        const data = String(cb.data || '');
        const msg = cb.message;
        const chatId = msg?.chat?.id;
        const messageId = msg?.message_id;
        const who = this.senderName(cb.from);

        if (!this.isAuthorizedChat(chatId)) {
            await this.notifier.answerCallbackQuery(cbId);
            return;
        }

        const parts = data.split(':');
        const scope = parts[0];
        const action = parts[1];
        const target = parts[2];

        try {
            if (scope === 'ord') {
                if (action === 'view' && target) {
                    await this.notifier.answerCallbackQuery(cbId, 'Consultando estado en vivo…');
                    const view = await this.orders.buildOrderDetailView(target);
                    if (messageId) {
                        await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                    }
                    return;
                }
                if (action === 'list') {
                    await this.notifier.answerCallbackQuery(cbId, 'Actualizado');
                    const view = await this.orders.buildTodayOrdersView();
                    if (messageId) {
                        await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                    }
                    return;
                }
                if (action === 'rep') {
                    await this.notifier.answerCallbackQuery(cbId, 'Consultando reparto en vivo…');
                    const view = await this.orders.buildActiveDeliveriesView();
                    if (messageId) {
                        await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                    }
                    return;
                }
            }

            if (scope === 'buy' && action === 'done' && target) {
                const ok = await this.store.markBuyItemDone(target, who);
                await this.notifier.answerCallbackQuery(cbId, ok ? '✅ Marcado como comprado' : 'Ya estaba tachado');
                const view = await this.buildBuyListView();
                if (messageId) {
                    await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                }
                return;
            }

            if (scope === 'buy' && action === 'refresh') {
                await this.notifier.answerCallbackQuery(cbId, 'Lista actualizada');
                const view = await this.buildBuyListView();
                if (messageId) {
                    await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                }
                return;
            }

            if (scope === 'rem' && action === 'del' && target) {
                const ok = await this.store.deleteReminder(target);
                await this.notifier.answerCallbackQuery(cbId, ok ? '🗑 Recordatorio eliminado' : 'Ya no estaba activo');
                const view = await this.buildRemindersView();
                if (messageId) {
                    await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                }
                return;
            }

            if (scope === 'rem' && action === 'ack') {
                await this.notifier.answerCallbackQuery(cbId, '✅ Marcado como visto');
                if (messageId && msg?.text) {
                    const updated = `${escapeHtml(msg.text)}\n\n✅ <i>Visto por ${escapeHtml(who)} (${formatChileTime(new Date())})</i>`;
                    await this.notifier.editMessageText(chatId, messageId, updated);
                }
                return;
            }

            if (scope === 'store' && action === 'ask' && target) {
                const labels: Record<string, string> = {
                    del_off: 'pausar el DELIVERY en lomasrico.cl (quedará solo retiro)',
                    del_on: 'reactivar el DELIVERY en lomasrico.cl',
                    web_off: 'CERRAR todos los pedidos web en lomasrico.cl',
                    web_on: 'ABRIR los pedidos web en lomasrico.cl',
                };
                const desc = labels[target];
                if (!desc) {
                    await this.notifier.answerCallbackQuery(cbId);
                    return;
                }
                await this.notifier.answerCallbackQuery(cbId);
                if (messageId) {
                    await this.notifier.editMessageText(
                        chatId,
                        messageId,
                        `⚠️ <b>Confirmar cambio en tienda web</b>\n\n¿Seguro que quieres <b>${desc}</b>?`,
                        {
                            inline_keyboard: [
                                [
                                    { text: '✅ Sí, confirmar', callback_data: `store:do:${target}` },
                                    { text: '❌ Cancelar', callback_data: 'store:cancel' },
                                ],
                            ],
                        },
                    );
                }
                return;
            }

            if (scope === 'store' && action === 'do' && target) {
                const actor = `Telegram (${who})`;
                if (target === 'del_off') await this.storeSettings.update({ webDeliveryEnabled: false }, actor);
                else if (target === 'del_on') await this.storeSettings.update({ webDeliveryEnabled: true }, actor);
                else if (target === 'web_off') await this.storeSettings.update({ webOrdersEnabled: false }, actor);
                else if (target === 'web_on') await this.storeSettings.update({ webOrdersEnabled: true }, actor);

                await this.notifier.answerCallbackQuery(cbId, '✅ Cambio aplicado');
                const view = await this.buildStoreView();
                if (messageId) {
                    await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                }
                return;
            }

            if (scope === 'store' && action === 'cancel') {
                await this.notifier.answerCallbackQuery(cbId, 'Cancelado');
                const view = await this.buildStoreView();
                if (messageId) {
                    await this.notifier.editMessageText(chatId, messageId, view.text, view.replyMarkup);
                }
                return;
            }

            await this.notifier.answerCallbackQuery(cbId);
        } catch (err: any) {
            this.logger.warn(`handleCallback error (${data}): ${err?.message || err}`);
            await this.notifier.answerCallbackQuery(cbId, 'Error procesando acción');
        }
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // COMANDOS INDIVIDUALES
    // ─────────────────────────────────────────────────────────────────────────────

    private buildHelpMessage(): string {
        return [
            `🍣 <b>Bot Admins — Lo Más Rico</b>`,
            '',
            `<b>📦 Pedidos y Reparto</b>`,
            `• /pedidos — Pedidos de hoy (programados, cocina, reparto, entregados)`,
            `• <code>/pedido 2285</code> o <code>/pedido maria</code> — Estado completo y repartidor en vivo`,
            `• /reparto — Todos los deliveries activos ahora (propio y PedidosYa)`,
            '',
            `<b>💰 Caja y Ventas</b>`,
            `• /hoy — Ventas de hoy (canales, pagos, top platos)`,
            `• /caja — Turno abierto y efectivo esperado`,
            `• /cierre — Último cierre de caja`,
            '',
            `<b>🛒 Compras y Recordatorios</b>`,
            `• <code>/falta 5kg palta</code> — Agrega a lista de compras (puedes separar por comas)`,
            `• /compras — Ver lista pendiente y tachar con botón`,
            `• <code>/recordar lunes 08:30 pedir salmón</code> — Aviso semanal`,
            `• <code>/recordar mañana 09:00 revisar envases</code> — Aviso puntual`,
            `• <code>/recordar en 2h revisar congelador</code> — Aviso rápido`,
            `• /recordatorios — Ver o borrar recordatorios`,
            '',
            `<b>📦 Inventario y Operación</b>`,
            `• <code>/stock salmón</code> — Buscar stock de un insumo`,
            `• /bajo — Insumos agotados o bajo mínimo`,
            `• /tienda — Ver/pausar delivery o pedidos web`,
            `• /web — Revisar pedidos web sin cocina`,
            `• /mesas — Mesas abiertas en salón`,
        ].join('\n');
    }

    private async buildTodayReport(opts?: { title?: string }): Promise<string> {
        const { start, end, dateKey } = getChileDayBounds(new Date());
        const sales = await (this.prisma as any).sale.findMany({
            where: {
                createdAt: { gte: start, lt: end },
                OR: [{ paymentStatus: 'APPROVED' }, { status: 'CANCELLED' }],
            },
            select: {
                id: true,
                total: true,
                channel: true,
                paymentMethod: true,
                paymentStatus: true,
                status: true,
                items: {
                    select: {
                        quantity: true,
                        sellingProduct: { select: { name: true } },
                    },
                },
            },
        });

        const approved = sales.filter((s: any) => s.paymentStatus === 'APPROVED' && s.status !== 'CANCELLED');
        const cancelled = sales.filter((s: any) => s.status === 'CANCELLED');

        const totalRev = approved.reduce((sum: number, s: any) => sum + (Number(s.total) || 0), 0);
        const avgTicket = approved.length ? Math.round(totalRev / approved.length) : 0;

        const byChannel = new Map<string, { count: number; total: number }>();
        const byMethod = new Map<string, number>();
        const byProduct = new Map<string, number>();

        for (const s of approved) {
            const ch = channelLabel(s.channel);
            const prevCh = byChannel.get(ch) || { count: 0, total: 0 };
            prevCh.count += 1;
            prevCh.total += Number(s.total) || 0;
            byChannel.set(ch, prevCh);

            const pm = paymentMethodLabel(s.paymentMethod);
            byMethod.set(pm, (byMethod.get(pm) || 0) + (Number(s.total) || 0));

            for (const it of s.items || []) {
                const name = it.sellingProduct?.name || 'Producto';
                byProduct.set(name, (byProduct.get(name) || 0) + (Number(it.quantity) || 1));
            }
        }

        const topProducts = [...byProduct.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3);

        const title = opts?.title || `📊 RESUMEN DE HOY (${dateKey})`;
        const lines: string[] = [
            `<b>${title}</b>`,
            `💵 Venta aprobada: <b>${formatClp(totalRev)}</b>`,
            `🧾 Pedidos: <b>${approved.length}</b> · Ticket prom: <b>${formatClp(avgTicket)}</b>`,
        ];

        if (byChannel.size) {
            lines.push('', `<b>Por canal:</b>`);
            for (const [ch, v] of [...byChannel.entries()].sort((a, b) => b[1].total - a[1].total)) {
                lines.push(`• ${escapeHtml(ch)}: <b>${formatClp(v.total)}</b> (${v.count})`);
            }
        }

        if (byMethod.size) {
            lines.push('', `<b>Por pago:</b>`);
            for (const [pm, amt] of [...byMethod.entries()].sort((a, b) => b[1] - a[1])) {
                lines.push(`• ${escapeHtml(pm)}: <b>${formatClp(amt)}</b>`);
            }
        }

        if (topProducts.length) {
            lines.push('', `🏆 <b>Top vendidos:</b>`);
            topProducts.forEach(([name, qty], idx) => {
                lines.push(`${idx + 1}. ${escapeHtml(name)} (<b>${qty}</b>)`);
            });
        }

        if (cancelled.length) {
            const cancelledTotal = cancelled.reduce((s: number, x: any) => s + (Number(x.total) || 0), 0);
            lines.push('', `🚫 Anulados hoy: <b>${cancelled.length}</b> (${formatClp(cancelledTotal)})`);
        }

        return lines.join('\n');
    }

    private async buildOpenCashReport(): Promise<string> {
        const openShifts = await (this.prisma as any).cashShift.findMany({
            where: {
                status: 'OPEN',
                cashier: { role: 'CASHIER' },
            },
            include: {
                cashier: { select: { id: true, name: true } },
                transactions: true,
            },
            orderBy: { openingTime: 'desc' },
        });

        if (!openShifts.length) {
            return `💵 <b>CAJA ACTUAL</b>\nNo hay ningún turno de cajera abierto en este momento.`;
        }

        const blocks: string[] = [`💵 <b>CAJA EN VIVO</b>`];
        for (const sh of openShifts) {
            const summary = await this.shifts.cashSummary(sh);
            const totalSales = Object.values(summary.byMethod || {}).reduce((a: number, b: any) => a + (Number(b) || 0), 0);
            const ageHours = Math.floor((Date.now() - new Date(sh.openingTime).getTime()) / 3_600_000);
            const ageWarn = ageHours >= 16 ? ` ⚠️ <i>(abierto hace ${ageHours}h)</i>` : '';

            blocks.push(
                '',
                `👤 <b>${escapeHtml(sh.cashier?.name || 'Cajera')}</b> · desde ${formatChileDateTime(sh.openingTime)}${ageWarn}`,
                `• Ventas del turno: <b>${summary.salesCount}</b> (${formatClp(totalSales)})`,
                `• Efectivo ventas: ${formatClp(summary.byMethod?.CASH || 0)}`,
                `• Apertura: ${formatClp(summary.startAmount)}`,
                ...(summary.withdrawals > 0 ? [`• Retiros: -${formatClp(summary.withdrawals)}`] : []),
                ...(summary.expenses > 0 ? [`• Gastos: -${formatClp(summary.expenses)}`] : []),
                `• <b>Esperado en cajón: ${formatClp(summary.expectedCash)}</b>`,
            );
        }

        return blocks.join('\n');
    }

    private async buildLastCloseReport(): Promise<string> {
        const last = await (this.prisma as any).cashShift.findFirst({
            where: {
                status: 'CLOSED',
                cashier: { role: 'CASHIER' },
            },
            include: {
                cashier: { select: { id: true, name: true } },
                transactions: true,
            },
            orderBy: { closingTime: 'desc' },
        });

        if (!last) {
            return `🧾 No hay cierres de caja registrados aún.`;
        }

        const summary = await this.shifts.cashSummary(last);
        const counted = Number(last.endAmount || 0);
        const expected = Number(summary.expectedCash ?? last.systemAmount ?? 0);
        const diff = counted - expected;
        const diffIcon = diff === 0 ? '✅' : Math.abs(diff) >= this.notifier.cashDiffAlertThreshold ? '🚨' : '⚠️';
        const diffText =
            diff === 0
                ? 'Cuadrada ($0)'
                : diff > 0
                  ? `Sobrante +${formatClp(diff)}`
                  : `Faltante ${formatClp(diff)}`;
        const totalSales = Object.values(summary.byMethod || {}).reduce((a: number, b: any) => a + (Number(b) || 0), 0);

        const lines = [
            `🧾 <b>ÚLTIMO CIERRE DE CAJA</b>`,
            `👤 <b>${escapeHtml(last.cashier?.name || 'Cajera')}</b>`,
            `🕒 ${formatChileDateTime(last.openingTime)} → ${formatChileDateTime(last.closingTime)}`,
            `📦 Ventas: <b>${summary.salesCount}</b> · Total: <b>${formatClp(totalSales)}</b>`,
            `• Esperado: <b>${formatClp(expected)}</b>`,
            `• Contado: <b>${formatClp(counted)}</b>`,
            `${diffIcon} <b>${diffText}</b>`,
        ];
        if (last.note) lines.push(`📝 Nota: <i>${escapeHtml(last.note)}</i>`);
        return lines.join('\n');
    }

    private async handleAddBuyItem(args: string, who: string, replyOpts: { chatId: string; threadId?: number }) {
        if (!args) {
            await this.notifier.sendMessage(
                `🛒 Dime qué falta comprar.\nEjemplo: <code>/falta 5kg palta, bolsas medianas</code>`,
                replyOpts,
            );
            return;
        }
        const parts = args
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        const created = await this.store.addBuyItems(parts, who);
        if (!created.length) {
            await this.notifier.sendMessage(`No pude anotar ese ítem. Intenta de nuevo.`, replyOpts);
            return;
        }
        const listText = created.map((c) => `• ${escapeHtml(c.text)}`).join('\n');
        await this.notifier.sendMessage(
            `📝 <b>Anotado a /compras</b> (por ${escapeHtml(who)}):\n${listText}`,
            replyOpts,
        );
    }

    private async buildBuyListView(): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const manual = await this.store.listOpenBuyItems();
        let invLow: any[] = [];
        let invOut: any[] = [];
        try {
            const preview = await this.inventoryAlerts.getBuyListPreview();
            invOut = preview.outOfStock || [];
            invLow = preview.lowStock || [];
        } catch {
            // Si inventario aún no está configurado, mostramos solo la lista manual
        }

        const lines: string[] = [`🛒 <b>LISTA DE COMPRAS</b>`];

        if (manual.length) {
            lines.push('', `<b>📝 Anotado en el grupo (${manual.length}):</b>`);
            manual.forEach((item, idx) => {
                lines.push(`${idx + 1}. <b>${escapeHtml(item.text)}</b> <i>(${escapeHtml(item.addedBy)})</i>`);
            });
        } else {
            lines.push('', `<i>No hay compras manuales pendientes. Usa <code>/falta ...</code> para anotar.</i>`);
        }

        const invAll = [...invOut, ...invLow];
        if (invAll.length) {
            lines.push('', `<b>📦 Sugerido por Inventario (${invAll.length}):</b>`);
            for (const i of invAll.slice(0, 10)) {
                const icon = i.status === 'OUT' ? '🔴' : '🟠';
                lines.push(`${icon} ${escapeHtml(i.name)}: +${i.suggestedBuy} ${escapeHtml(i.unit)}`);
            }
            if (invAll.length > 10) {
                lines.push(`<i>...y ${invAll.length - 10} más (usa /bajo).</i>`);
            }
        }

        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
        // Hasta 12 botones de tachar (2 por fila para que sea cómodo en el celular)
        const buttonItems = manual.slice(0, 12);
        for (let i = 0; i < buttonItems.length; i += 2) {
            const row = buttonItems.slice(i, i + 2).map((item) => ({
                text: `✅ ${item.text.slice(0, 22)}${item.text.length > 22 ? '…' : ''}`,
                callback_data: `buy:done:${item.id}`,
            }));
            keyboard.push(row);
        }
        keyboard.push([{ text: '🔄 Actualizar lista', callback_data: 'buy:refresh' }]);

        return {
            text: lines.join('\n'),
            replyMarkup: { inline_keyboard: keyboard },
        };
    }

    private async sendBuyList(replyOpts: { chatId: string; threadId?: number }) {
        const view = await this.buildBuyListView();
        await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
    }

    private async handleAddReminder(args: string, who: string, replyOpts: { chatId: string; threadId?: number }) {
        const parsed = parseReminderInput(args, new Date());
        if ('error' in parsed) {
            await this.notifier.sendMessage(`⏰ ${parsed.error}`, replyOpts);
            return;
        }
        const created = await this.store.createReminder({
            ...parsed,
            createdBy: who,
        });

        const freqLabel =
            created.scheduleType === 'DAILY'
                ? 'Todos los días'
                : created.scheduleType === 'WEEKLY' && created.dayOfWeek !== null
                  ? `Cada ${WEEKDAY_NAMES_ES[created.dayOfWeek]}`
                  : 'Una sola vez';

        await this.notifier.sendMessage(
            [
                `⏰ <b>Recordatorio guardado</b>`,
                `• Qué: <b>${escapeHtml(created.text)}</b>`,
                `• Frecuencia: ${freqLabel}`,
                `• Próximo aviso: <b>${formatChileDateTime(created.nextRunAt)}</b>`,
            ].join('\n'),
            replyOpts,
        );
    }

    private async buildRemindersView(): Promise<{ text: string; replyMarkup?: Record<string, unknown> }> {
        const list = await this.store.listActiveReminders();
        if (!list.length) {
            return {
                text:
                    `⏰ <b>RECORDATORIOS ACTIVOS</b>\n\nNo hay recordatorios programados.\n\n` +
                    `Ejemplo: <code>/recordar lunes 08:30 pedir salmón</code>`,
            };
        }

        const lines = [`⏰ <b>RECORDATORIOS ACTIVOS (${list.length})</b>`, ''];
        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];

        list.forEach((r, idx) => {
            const freq =
                r.scheduleType === 'DAILY'
                    ? 'Diario'
                    : r.scheduleType === 'WEEKLY' && r.dayOfWeek !== null
                      ? `Cada ${WEEKDAY_NAMES_ES[r.dayOfWeek]}`
                      : 'Puntual';
            lines.push(
                `${idx + 1}. <b>${escapeHtml(r.text)}</b>\n   🕒 ${freq} · Próx: ${formatChileDateTime(r.nextRunAt)}`,
            );
            if (idx < 10) {
                keyboard.push([
                    {
                        text: `🗑 Borrar #${idx + 1}: ${r.text.slice(0, 26)}${r.text.length > 26 ? '…' : ''}`,
                        callback_data: `rem:del:${r.id}`,
                    },
                ]);
            }
        });

        return {
            text: lines.join('\n'),
            replyMarkup: keyboard.length ? { inline_keyboard: keyboard } : undefined,
        };
    }

    private async sendRemindersList(replyOpts: { chatId: string; threadId?: number }) {
        const view = await this.buildRemindersView();
        await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
    }

    private async buildStockSearch(query: string): Promise<string> {
        const q = query.trim();
        if (!q) {
            return `📦 Escribe qué insumo buscar.\nEjemplo: <code>/stock salmón</code>`;
        }
        const items = await (this.prisma as any).inventoryItem.findMany({
            where: {
                isActive: true,
                name: { contains: q, mode: 'insensitive' },
            },
            orderBy: { name: 'asc' },
            take: 10,
        });

        if (!items.length) {
            return `📦 No encontré insumos con "<b>${escapeHtml(q)}</b>".`;
        }

        const lines = [`📦 <b>STOCK — "${escapeHtml(q)}"</b>`, ''];
        for (const it of items) {
            const stock = Number(it.currentStock) || 0;
            const min = Number(it.minStockThreshold) || 0;
            const icon = stock <= 0 ? '🔴' : min > 0 && stock <= min ? '🟠' : '🟢';
            const sup = it.supplier ? ` · ${escapeHtml(it.supplier)}` : '';
            lines.push(
                `${icon} <b>${escapeHtml(it.name)}</b>: <b>${stock} ${escapeHtml(it.unit)}</b> (mín ${min})${sup}`,
            );
        }
        return lines.join('\n');
    }

    private async buildLowStockReport(): Promise<string> {
        const preview = await this.inventoryAlerts.getBuyListPreview();
        const rows = [...preview.outOfStock, ...preview.lowStock];
        if (!rows.length) {
            return `✅ <b>INVENTARIO OK</b>\nNo hay insumos controlados bajo el mínimo en este momento.`;
        }

        const lines = [
            `📉 <b>INSUMOS BAJO MÍNIMO (${rows.length})</b>`,
            `🔴 Agotados: <b>${preview.outOfStock.length}</b> · 🟠 Bajo mínimo: <b>${preview.lowStock.length}</b>`,
            '',
        ];

        for (const r of rows.slice(0, 20)) {
            const icon = r.status === 'OUT' ? '🔴' : '🟠';
            const sup = r.supplier ? ` (${escapeHtml(r.supplier)})` : '';
            lines.push(
                `${icon} <b>${escapeHtml(r.name)}</b>${sup}: ${r.currentStock} ${escapeHtml(r.unit)} → comprar <b>+${r.suggestedBuy}</b>`,
            );
        }
        if (rows.length > 20) {
            lines.push(`<i>...y ${rows.length - 20} insumos más.</i>`);
        }
        if (preview.totalEstimatedCost > 0) {
            lines.push('', `💰 Costo estimado reposición: <b>${formatClp(preview.totalEstimatedCost)}</b>`);
        }
        return lines.join('\n');
    }

    private async buildStoreView(): Promise<{ text: string; replyMarkup: Record<string, unknown> }> {
        const admin = await this.storeSettings.getAdmin();
        const st = admin.status;
        const hoursLine = st.closedToday
            ? 'Cerrado hoy'
            : `${escapeHtml(st.opensAt || '--:--')} - ${escapeHtml(st.closesAt || '--:--')}`;
        const lines = [
            `🌐 <b>TIENDA WEB — lomasrico.cl</b>`,
            `• Estado ahora: ${st.open && st.ordersEnabled ? '🟢 ABIERTA' : '🔴 CERRADA'}`,
            `• Pedidos web: ${admin.webOrdersEnabled ? '🟢 Activados' : '🔴 Desactivados'}`,
            `• Delivery web: ${admin.webDeliveryEnabled ? '🟢 Activo' : '🟡 Pausado (solo retiro)'}`,
            `• Horario hoy: <b>${hoursLine}</b>`,
        ];
        if (admin.updatedBy) {
            lines.push(`• Último cambio por: <b>${escapeHtml(admin.updatedBy)}</b>`);
        }

        const deliveryBtn = admin.webDeliveryEnabled
            ? { text: '🟡 Pausar Delivery', callback_data: 'store:ask:del_off' }
            : { text: '🟢 Activar Delivery', callback_data: 'store:ask:del_on' };
        const webBtn = admin.webOrdersEnabled
            ? { text: '🔴 Cerrar Pedidos Web', callback_data: 'store:ask:web_off' }
            : { text: '🟢 Abrir Pedidos Web', callback_data: 'store:ask:web_on' };

        return {
            text: lines.join('\n'),
            replyMarkup: { inline_keyboard: [[deliveryBtn, webBtn]] },
        };
    }

    private async sendStoreStatus(replyOpts: { chatId: string; threadId?: number }) {
        const view = await this.buildStoreView();
        await this.notifier.sendMessage(view.text, { ...replyOpts, replyMarkup: view.replyMarkup });
    }

    private async buildWebOpsCheck(): Promise<string> {
        const { start, end } = getChileDayBounds(new Date());
        const webSales = await (this.prisma as any).sale.findMany({
            where: {
                channel: 'WEB',
                createdAt: { gte: start, lt: end },
                status: { not: 'CANCELLED' },
            },
            select: {
                id: true,
                code: true,
                total: true,
                paymentStatus: true,
                shippingData: true,
                createdAt: true,
                kitchenTickets: { select: { id: true } },
            },
            orderBy: { createdAt: 'desc' },
        });

        const approved = webSales.filter((s: any) => s.paymentStatus === 'APPROVED');
        const pending = webSales.filter((s: any) => s.paymentStatus === 'PENDING');
        const nowMs = Date.now();
        const scheduledWaiting = approved.filter((s: any) => {
            if (s.kitchenTickets?.length) return false;
            const raw = (s.shippingData as any)?.scheduledFor;
            return raw && new Date(String(raw)).getTime() > nowMs + 60 * 60_000;
        });
        const missingKitchen = approved.filter((s: any) => {
            if (s.kitchenTickets?.length) return false;
            const raw = (s.shippingData as any)?.scheduledFor;
            return !(raw && new Date(String(raw)).getTime() > nowMs + 60 * 60_000);
        });

        const lines = [
            `🌐 <b>CHEQUEO PEDIDOS WEB (HOY)</b>`,
            `• Pagados: <b>${approved.length}</b>`,
            ...(scheduledWaiting.length ? [`• Programados para más tarde: <b>${scheduledWaiting.length}</b>`] : []),
            `• Abandonados (sin pagar): <b>${pending.length}</b>`,
        ];

        if (missingKitchen.length) {
            lines.push('', `🚨 <b>PAGADOS SIN TICKET EN COCINA (${missingKitchen.length}):</b>`);
            for (const s of missingKitchen.slice(0, 10)) {
                const rawCode = String(s.code || '').trim();
                const code = rawCode ? (rawCode.startsWith('#') ? rawCode : `#${rawCode}`) : `#${s.id.slice(0, 6)}`;
                lines.push(`• <b>${escapeHtml(code)}</b> — ${formatClp(s.total)} (${formatChileTime(s.createdAt)})`);
            }
        } else {
            lines.push('', `✅ Todos los pedidos web pagados de ahora llegaron a cocina.`);
        }

        return lines.join('\n');
    }

    private async buildOpenTablesReport(): Promise<string> {
        const tables = await this.shifts.listOpenFloorTables();
        if (!tables.length) {
            return `🍽 <b>SALÓN</b>\nNo hay mesas abiertas ni cuentas pendientes de cobro.`;
        }
        const list = tables.map((t) => `• ${escapeHtml(t.name || `Mesa ${t.number}`)}`).join('\n');
        return `🍽 <b>MESAS ABIERTAS (${tables.length})</b>\n${list}`;
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // CRON CADA MINUTO: recordatorios + lista matutina 08:30 + resumen nocturno 22:30
    // ─────────────────────────────────────────────────────────────────────────────

    @Cron('* * * * *')
    async onMinuteTick() {
        if (!this.notifier.isReady() || this.tickRunning) return;
        this.tickRunning = true;
        try {
            const now = new Date();
            await this.dispatchDueReminders(now);
            await this.dispatchScheduledDigests(now);
        } catch (err: any) {
            this.logger.warn(`onMinuteTick error: ${err?.message || err}`);
        } finally {
            this.tickRunning = false;
        }
    }

    private async dispatchDueReminders(now: Date) {
        const due = await this.store.getDueReminders(now);
        for (const rem of due) {
            try {
                // Avanzamos primero para evitar duplicados si el envío tarda
                await this.store.advanceOrCompleteReminder(rem, now);
                const freqNote =
                    rem.scheduleType === 'DAILY'
                        ? ' (se repite diario)'
                        : rem.scheduleType === 'WEEKLY' && rem.dayOfWeek !== null
                          ? ` (cada ${WEEKDAY_NAMES_ES[rem.dayOfWeek]})`
                          : '';
                await this.notifier.sendMessage(
                    `⏰ <b>RECORDATORIO</b>${freqNote}\n\n📌 <b>${escapeHtml(rem.text)}</b>\n<i>Anotado por ${escapeHtml(rem.createdBy)}</i>`,
                    {
                        topic: 'compras',
                        replyMarkup: {
                            inline_keyboard: [[{ text: '✅ Visto / Listo', callback_data: `rem:ack:${rem.id}` }]],
                        },
                    },
                );
            } catch (err: any) {
                this.logger.warn(`Error enviando recordatorio ${rem.id}: ${err?.message || err}`);
            }
        }
    }

    private async dispatchScheduledDigests(now: Date) {
        const p = getChileParts(now);
        const { dateKey } = getChileDayBounds(now);
        const nowMin = p.hour * 60 + p.minute;

        // 1. Recordatorio matutino de lista de compras (default 08:30 Chile, solo si hay ítems)
        const morning = this.getCronClock('TELEGRAM_MORNING_BUY_HOUR', 8, 30);
        const morningMin = morning.hour * 60 + morning.minute;
        if (nowMin >= morningMin && nowMin < morningMin + 15) {
            const openItems = await this.store.listOpenBuyItems();
            if (openItems.length > 0 && (await this.store.claimDailySlot('morning_buy_list', dateKey))) {
                const view = await this.buildBuyListView();
                await this.notifier.sendMessage(
                    `☀️ <b>BUENOS DÍAS — COMPRAS PENDIENTES</b>\n\n${view.text}`,
                    { topic: 'compras', replyMarkup: view.replyMarkup },
                );
            }
        }

        // 2. Resumen nocturno del día (default 22:30 Chile)
        const nightly = this.getCronClock('TELEGRAM_NIGHTLY_SUMMARY_HOUR', 22, 30);
        const nightlyMin = nightly.hour * 60 + nightly.minute;
        if (nowMin >= nightlyMin && nowMin < nightlyMin + 15) {
            if (await this.store.claimDailySlot('nightly_summary', dateKey)) {
                const summaryText = await this.buildTodayReport({
                    title: `🌙 RESUMEN DE CIERRE DEL DÍA (${dateKey})`,
                });
                const openShifts = await (this.prisma as any).cashShift.findMany({
                    where: { status: 'OPEN', cashier: { role: 'CASHIER' } },
                    include: { cashier: { select: { name: true } } },
                });
                const openWarning = openShifts.length
                    ? `\n\n⚠️ <b>Turnos de cajera aún abiertos:</b> ${openShifts.map((s: any) => escapeHtml(s.cashier?.name || 'Cajera')).join(', ')}`
                    : `\n\n✅ Todas las cajas de cajeras cerradas.`;

                await this.notifier.sendMessage(`${summaryText}${openWarning}`, { topic: 'caja' });
            }
        }
    }
}
