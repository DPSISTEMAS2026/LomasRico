import { Controller, Get, Post, Put, Body, Param, Patch, Delete, Query, Logger, UseGuards } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { AvailabilityService } from '../availability/availability.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MANAGER_ROLES, STAFF_ROLES } from '../auth/access';
import { Roles } from '../auth/roles.decorator';

@Controller('inventory')
@UseGuards(JwtAuthGuard)
@Roles(...MANAGER_ROLES)
export class InventoryController {
    private readonly logger = new Logger(InventoryController.name);

    constructor(
        private readonly service: InventoryService,
        private readonly availabilityService: AvailabilityService,
    ) { }

    @Roles(...STAFF_ROLES)
    @Get()
    findAll(@Query('includeInactive') includeInactive?: string) {
        this.logger.log('GET /inventory hit');
        return this.service.findAll(includeInactive === 'true');
    }

    @Post()
    create(@Body() data: any) {
        this.logger.log('POST /inventory hit');
        return this.service.create(data);
    }

    @Get('alerts/all')
    getAlerts() {
        return this.service.getAlerts();
    }

    // ─── CATEGORY MANAGEMENT ────────────────────────────────
    @Patch('category/rename')
    async renameCategory(@Body() body: { oldName: string; newName: string }) {
        this.logger.log(`PATCH /inventory/category/rename — ${body.oldName} → ${body.newName}`);
        const result = await this.service.renameCategory(body.oldName, body.newName);
        this.availabilityService.invalidateCache();
        return result;
    }

    @Delete('category/:name')
    async deleteCategory(
        @Param('name') name: string,
        @Query('action') action?: string,
    ) {
        this.logger.log(`DELETE /inventory/category/${name} — action: ${action || 'reassign'}`);
        const result = await this.service.deleteCategory(name, action || 'reassign');
        this.availabilityService.invalidateCache();
        return result;
    }

    @Get(':id')
    findOne(@Param('id') id: string) { return this.service.findOne(id); }

    @Patch(':id')
    async update(@Param('id') id: string, @Body() data: any) {
        const result = await this.service.update(id, data);
        this.availabilityService.invalidateCache();
        return result;
    }

    @Post(':id/restock')
    async restock(@Param('id') id: string, @Body() body: { quantity: number; unitCost: number; note?: string }) {
        const result = await this.service.restock(id, body.quantity, body.unitCost, { note: body.note });
        this.availabilityService.invalidateCache();
        return result;
    }

    // ─── MERMA / WASTE ──────────────────────────────────────
    @Post(':id/waste')
    async registerWaste(
        @Param('id') id: string,
        @Body() body: { quantity: number; reason: string; note?: string },
    ) {
        this.logger.log(`POST /inventory/${id}/waste — qty: ${body.quantity}, reason: ${body.reason}`);
        const result = await this.service.registerWaste(id, body.quantity, body.reason, body.note);
        this.availabilityService.invalidateCache();
        return result;
    }

    // ─── PRODUCCIÓN DE SUB-RECETA ───────────────────────────
    @Put(':id/formula')
    async savePreparationFormula(
        @Param('id') id: string,
        @Body() body: { baseWeight?: number; items?: { ingredientId: string; quantity: number; unit?: string; role?: string }[] },
    ) {
        const result = await this.service.savePreparationFormula(id, body);
        this.availabilityService.invalidateCache();
        return result;
    }

    @Post(':id/produce')
    async produceSubRecipe(
        @Param('id') id: string,
        @Body() body: { batches?: number },
    ) {
        this.logger.log(`POST /inventory/${id}/produce — batches: ${body.batches || 1}`);
        const result = await this.service.produceSubRecipe(id, body.batches || 1);
        this.availabilityService.invalidateCache();
        return result;
    }

    // ─── HISTORIAL DE MOVIMIENTOS ────────────────────────────
    @Get(':id/movements')
    getMovements(
        @Param('id') id: string,
        @Query('limit') limit?: string,
    ) {
        return this.service.getMovements(id, parseInt(limit || '50'));
    }

    @Get(':id/price-history')
    getPriceHistory(
        @Param('id') id: string,
        @Query('days') days?: string,
    ) {
        return this.service.getPriceHistory(id, parseInt(days || '30', 10));
    }

    // ─── HISTORIAL GLOBAL ───────────────────────────────────
    @Get('movements/all')
    getAllMovements(
        @Query('limit') limit?: string,
        @Query('reason') reason?: string,
    ) {
        return this.service.getAllMovements(parseInt(limit || '100'), reason);
    }

    @Delete(':id')
    delete(@Param('id') id: string) { return this.service.delete(id); }

    @Post('seed/force')
    async forceSeed() {
        return this.service.forceSeed();
    }
}
