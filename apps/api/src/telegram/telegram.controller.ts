import { Body, Controller, Get, Headers, HttpCode, Logger, Post, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { MANAGER_ROLES, Public } from '../auth/access';
import { Roles } from '../auth/roles.decorator';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramNotifierService } from './telegram-notifier.service';

function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

@Controller('telegram')
export class TelegramController {
    private readonly logger = new Logger('TelegramController');

    constructor(
        private readonly bot: TelegramBotService,
        private readonly notifier: TelegramNotifierService,
    ) {}

    /**
     * Webhook llamado por los servidores de Telegram.
     * Si TELEGRAM_WEBHOOK_SECRET está configurado, valida la cabecera oficial de Telegram.
     */
    @Public()
    @Post('webhook')
    @HttpCode(200)
    async webhook(
        @Body() update: any,
        @Headers('x-telegram-bot-api-secret-token') secretHeader?: string,
    ) {
        const expected = this.notifier.webhookSecret;
        if (expected && (!secretHeader || !safeEqual(String(secretHeader), expected))) {
            throw new UnauthorizedException('Webhook Telegram no autorizado');
        }
        // Procesamos de forma segura sin devolver 500 a Telegram para evitar reintentos infinitos
        await this.bot.handleUpdate(update).catch((err: any) => {
            this.logger.error(`Error procesando update Telegram: ${err?.message || err}`);
        });
        return { ok: true };
    }

    @Roles(...MANAGER_ROLES)
    @Get('status')
    status() {
        return this.bot.getStatus();
    }

    @Roles(...MANAGER_ROLES)
    @Post('test')
    async sendTest() {
        if (!this.notifier.isReady()) {
            return {
                ok: false,
                reason: 'Falta configurar TELEGRAM_BOT_TOKEN o TELEGRAM_ADMIN_CHAT_ID en las variables de entorno.',
            };
        }
        const res = await this.notifier.sendMessage(
            `✅ <b>Bot de Lo Más Rico conectado</b>\n\nYa puedes usar /ayuda para ver todos los comandos disponibles.`,
            { topic: 'ops' },
        );
        return { ok: Boolean(res), messageId: res?.message_id ?? null };
    }
}
