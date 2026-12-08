import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { MANAGER_ROLES } from '../auth/access';
import { ConsumptionEngineService, RuleItemInput, RuleProductInput } from './consumption-engine.service';
import { InventoryAlertsService } from './inventory-alerts.service';

@Controller('inventory-v2')
@UseGuards(JwtAuthGuard)
@Roles(...MANAGER_ROLES)
export class InventoryV2Controller {
    constructor(
        private readonly engine: ConsumptionEngineService,
        private readonly alerts: InventoryAlertsService,
    ) {}

    // ─── FICHAS DE CONSUMO (RECETAS POR FORMA DE VENTA) ───────────────

    @Get('sheets')
    listSheets() {
        return this.engine.listSheets();
    }

    @Get('sheets/:productId')
    getSheet(@Param('productId') productId: string) {
        return this.engine.getSheet(productId);
    }

    @Put('sheets/:productId/base')
    upsertBaseRule(
        @Param('productId') productId: string,
        @Body() body: {
            kind?: string;
            weightGrams?: number | null;
            proteinGrams?: number | null;
            notes?: string;
            items?: RuleItemInput[];
            products?: RuleProductInput[];
        },
    ) {
        return this.engine.upsertBaseRule(productId, body);
    }

    @Put('sheets/:productId/option/:optionId')
    upsertOptionRule(
        @Param('productId') productId: string,
        @Param('optionId') optionId: string,
        @Body() body: {
            kind?: string;
            channel?: string;
            weightGrams?: number | null;
            proteinGrams?: number | null;
            multiplier?: number;
            notes?: string;
            items?: RuleItemInput[];
            products?: RuleProductInput[];
        },
    ) {
        return this.engine.upsertOptionRule(productId, optionId, body);
    }

    @Delete('rules/:ruleId')
    deleteRule(@Param('ruleId') ruleId: string) {
        return this.engine.deleteRule(ruleId);
    }

    @Put('modifier-option/:optionId/link')
    linkModifierOption(
        @Param('optionId') optionId: string,
        @Body() body: { inventoryItemId?: string | null },
    ) {
        return this.engine.linkModifierOptionToInventory(optionId, body?.inventoryItemId || null);
    }

    @Get('modifier-option/:optionId/rule')
    getOptionRule(@Param('optionId') optionId: string) {
        return this.engine.getOptionDetail(optionId);
    }

    @Put('modifier-option/:optionId/rule')
    upsertGlobalOptionRule(
        @Param('optionId') optionId: string,
        @Body() body: { kind?: string; weightGrams?: number | null; proteinGrams?: number | null; multiplier?: number; items?: RuleItemInput[] },
    ) {
        return this.engine.upsertGlobalOptionRule(optionId, body);
    }

    @Get('modifier-group/:groupId/rules')
    getGroupRules(@Param('groupId') groupId: string) {
        return this.engine.getGroupRules(groupId);
    }

    @Put('modifier-group/:groupId/rules')
    upsertGroupRules(
        @Param('groupId') groupId: string,
        @Body() body: { entries: any[] },
    ) {
        return this.engine.upsertGroupRules(groupId, body?.entries || []);
    }

    @Get('items/:id/usage')
    getItemUsage(@Param('id') id: string) {
        return this.engine.getItemUsage(id);
    }

    // ─── REPORTE DE CONSUMO POR VENTAS ────────────────────────────────

    @Get('consumption')
    getConsumptionReport(
        @Query('days') days?: string,
        @Query('from') from?: string,
        @Query('to') to?: string,
    ) {
        const parsedDays = days ? parseInt(days, 10) : undefined;
        return this.engine.getConsumptionReport({ days: parsedDays, from, to });
    }

    // ─── AVISOS AL DUEÑO POR CORREO (BREVO) ───────────────────────────

    @Get('alerts/settings')
    getAlertSettings() {
        return this.alerts.getSettings();
    }

    @Put('alerts/settings')
    updateAlertSettings(@Body() body: any) {
        return this.alerts.updateSettings(body);
    }

    @Get('alerts/preview')
    getBuyListPreview() {
        return this.alerts.getBuyListPreview();
    }

    @Post('alerts/send-test')
    sendTestAlert(@Body() body: { email?: string }) {
        return this.alerts.sendTestAlert(body?.email);
    }

    @Post('alerts/send-daily-now')
    sendDailyNow(@Body() body: { email?: string }) {
        return this.alerts.sendDailyBuyList(body?.email);
    }

    @Get('alerts/logs')
    getAlertLogs(@Query('limit') limit?: string) {
        return this.alerts.getLogs(parseInt(limit || '30', 10));
    }
}
