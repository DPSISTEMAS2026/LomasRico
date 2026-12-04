import { Controller, Post, Get, Body, Param, Query, HttpCode, Headers, ForbiddenException, Req } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { CreatePaymentDto } from './dto/payment.dto';
import { CASH_ROLES, FLOOR_ROLES, MANAGER_ROLES, Public, STAFF_ROLES } from '../auth/access';
import { Roles } from '../auth/roles.decorator';
import { TuuTerminalService, cardTerminalKind } from './tuu-terminal.service';
import { TerminalFinalizeService, type PosTerminalDraft } from './terminal-finalize.service';
import { webPaymentProvider } from './tuu-online.service';
import { StoreSettingsService } from '../store-settings/store-settings.service';

@Controller('payments')
export class PaymentsController {
    constructor(
        private readonly paymentsService: PaymentsService,
        private readonly terminal: TuuTerminalService,
        private readonly terminalFinalize: TerminalFinalizeService,
        private readonly store: StoreSettingsService,
    ) { }

    /**
     * Crea el pago del pedido web en la pasarela configurada (Mercado Pago o TUU)
     * y retorna el link al que el frontend redirige al cliente.
     */
    @Public()
    @Post('create-preference')
    async createPreference(@Body() dto: CreatePaymentDto) {
        if (!(await this.store.isWebOrdersEnabled())) {
            throw new ForbiddenException('Los pedidos web aún no están disponibles');
        }
        return this.paymentsService.createPreference(dto);
    }

    /**
     * Webhook de MercadoPago. Recibe notificaciones IPN/Webhooks cuando un pago cambia de estado.
     * IMPORTANTE: Esta URL debe ser PÚBLICA (HTTPS). Para desarrollo local usa ngrok.
     */
    @Public()
    @Post('webhook')
    @HttpCode(200) // MP espera 200 OK de vuelta
    async mercadoPagoWebhook(
        @Query() query: any,
        @Body() body: any,
        @Headers('x-signature') signature: string,
    ) {
        return this.paymentsService.processWebhook(query, body);
    }

    /** Aviso del checkout TUU (x-www-form-urlencoded, firmado). */
    @Public()
    @Post('tuu/callback')
    @HttpCode(200)
    tuuCallback(@Body() body: any) {
        return this.paymentsService.processTuuCallback(body || {});
    }

    /**
     * Confirmación desde el navegador al volver de TUU (x_url_complete).
     * El callback server-to-server a veces no llega; esta ruta usa los mismos campos firmados.
     */
    @Public()
    @Post('tuu/complete')
    @HttpCode(200)
    tuuComplete(@Body() body: any) {
        return this.paymentsService.processTuuCallback(body || {});
    }

    /** Dueño/admin: fuerza confirmación de un pedido web PENDING (pago verificado a mano). */
    @Roles(...MANAGER_ROLES)
    @Post('manual-confirm')
    manualConfirm(@Body() body: { code?: string; orderId?: string }) {
        return this.paymentsService.manualConfirmPending(body?.code, body?.orderId);
    }

    /** Dueño/admin: reenvía el correo de confirmación del pedido. */
    @Roles(...MANAGER_ROLES)
    @Post('resend-confirmation')
    resendConfirmation(@Body() body: { code?: string; orderId?: string }) {
        return this.paymentsService.resendConfirmation(body?.orderId || body?.code || '');
    }

    @Roles(...STAFF_ROLES)
    @Get('config')
    config() {
        return { web: webPaymentProvider(), cardTerminal: cardTerminalKind() };
    }

    /** Envía un cobro con tarjeta a la máquina Point/TUU y respalda el borrador del carrito en DB + watcher servidor. */
    @Roles(...FLOOR_ROLES)
    @Post('terminal/charge')
    async terminalCharge(
        @Body() body: { amount: number; method: 'CREDIT' | 'DEBIT'; reference?: string; draft?: PosTerminalDraft },
        @Req() req: any,
    ) {
        const user = req.user;
        const canAutoFinalizePos = !!user && CASH_ROLES.includes(user.role) && Array.isArray(body?.draft?.items) && body.draft!.items.length > 0;
        const draftToSave = body?.draft && typeof body.draft === 'object' ? (body.draft as unknown as Record<string, unknown>) : undefined;
        const result = await this.terminal.charge({
            amount: body?.amount,
            method: body?.method,
            reference: body?.reference || '',
            actorId: user?.userId,
            draft: draftToSave,
        });
        if (canAutoFinalizePos && result?.key) {
            this.terminalFinalize.watchPosDraft(result.key, body.draft!, { id: user.userId, role: user.role });
        }
        return result;
    }

    @Roles(...FLOOR_ROLES)
    @Post('terminal/:key/cancel')
    terminalCancel(@Param('key') key: string) {
        this.terminalFinalize.stop(key);
        return this.terminal.cancel(key);
    }

    @Roles(...FLOOR_ROLES)
    @Get('terminal/:key')
    terminalStatus(@Param('key') key: string) {
        return this.terminal.status(key);
    }

    /**
     * Endpoint de simulación para pruebas locales (sin necesidad de redirigir a MP).
     * Body: { orderId: string, status: 'APPROVED' | 'REJECTED' }
     */
    @Roles(...MANAGER_ROLES)
    @Post('simulate-callback')
    async simulateCallback(@Body() body: { orderId: string, status: 'APPROVED' | 'REJECTED' }) {
        if (process.env.NODE_ENV === 'production') {
            throw new ForbiddenException('Simulación deshabilitada en producción');
        }
        return this.paymentsService.processSimulation(body.orderId, body.status);
    }
}
