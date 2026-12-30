import { Controller, Post, Body, Get, Headers, HttpCode, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { ShippingService } from './shipping.service';
import { ShippingQuoteDto } from './dto/shipping-quote.dto';
import { CASH_ROLES, MANAGER_ROLES, Public } from '../auth/access';
import { Roles } from '../auth/roles.decorator';

function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}

@Controller('shipping')
export class ShippingController {
    constructor(private readonly shippingService: ShippingService) { }

    @Public()
    @Post('quote')
    async getQuote(@Body() quoteDto: ShippingQuoteDto) {
        return this.shippingService.calculateQuote(quoteDto);
    }

    /**
     * Webhook de PedidosYa Envíos (SHIPPING_STATUS / PIN / cancelaciones).
     * PedidosYa envía authorizationKey en Authorization o x-api-key.
     */
    @Public()
    @Post('webhooks/pedidosya')
    @HttpCode(200)
    async pedidosYaWebhook(
        @Body() payload: any,
        @Headers('authorization') authHeader?: string,
        @Headers('x-api-key') apiKeyHeader?: string,
    ) {
        const expected = this.shippingService.getPedidosYaWebhookSecret();
        if (expected) {
            const rawAuth = String(authHeader || '').replace(/^Bearer\s+/i, '').trim();
            const rawKey = String(apiKeyHeader || '').trim();
            const ok =
                (rawAuth && safeEqual(rawAuth, expected)) ||
                (rawKey && safeEqual(rawKey, expected));
            if (!ok) {
                throw new UnauthorizedException('Webhook PedidosYa no autorizado');
            }
        }
        await this.shippingService.handlePedidosYaWebhook(payload).catch(() => undefined);
        return { ok: true };
    }

    @Roles(...MANAGER_ROLES)
    @Get('webhooks/pedidosya')
    getPedidosYaWebhooks() {
        return this.shippingService.getPedidosYaWebhookConfig();
    }

    @Roles(...CASH_ROLES)
    @Post('config/mode')
    setMode(@Body() body: { mode: 'EXTERNAL' | 'INTERNAL' }) {
        return this.shippingService.setDeliveryMode(body.mode);
    }

    @Roles(...CASH_ROLES)
    @Get('config/mode')
    getMode() {
        return this.shippingService.getDeliveryMode();
    }

    @Roles(...MANAGER_ROLES)
    @Post('config/radius')
    setRadius(@Body() body: { km: number }) {
        return this.shippingService.setMaxDistance(body.km);
    }
}
