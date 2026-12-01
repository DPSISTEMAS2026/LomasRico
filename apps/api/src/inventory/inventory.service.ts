import { Injectable, Logger, NotFoundException, InternalServerErrorException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { convertToInventoryUnit } from '../inventory-v2/consumption-engine.service';
import { INVENTORY_SEED } from './inventory.seed';

@Injectable()
export class InventoryService {
    private readonly logger = new Logger(InventoryService.name);
    private cacheAll: { data: any[]; ts: number } | null = null;
    private inflightAll: Promise<any[]> | null = null;
    private static readonly CACHE_TTL_MS = 30_000;

    constructor(private prisma: PrismaService) { }

    invalidateCache() {
        this.cacheAll = null;
    }

    private async tryPrisma<T>(fn: () => Promise<T>): Promise<T | null> {
        try {
            return await fn();
        } catch (e) {
            this.logger.error(`Prisma error: ${e.message}`);
            return null;
        }
    }

    private mapToUi(item: any) {
        if (!item) return null;

        let costPerUnit = Number(item.costPerUnit) || 0;

        // Calcular costo dinámicamente si es preparación y tiene receta
        if (item.type === 'PREPARATION' && item.productionRecipe) {
            const recipe = item.productionRecipe;
            const recipeItems = recipe.items || [];
            let totalRecipeCost = 0;

            for (const rItem of recipeItems) {
                const ingredientCost = Number(rItem.ingredient?.costPerUnit) || 0;
                totalRecipeCost += (Number(rItem.quantity) || 0) * ingredientCost;
            }

            const baseWeight = Number(recipe.baseWeight) || 1;
            if (baseWeight > 0) {
                costPerUnit = totalRecipeCost / baseWeight;
            }
        }

        return {
            id: item.id,
            name: item.name,
            category: item.category || 'GENERAL',
            currentStock: Number(item.currentStock) || 0,
            unit: item.unit,
            costPerUnit: costPerUnit,
            type: item.type,
            role: item.role,
            minStockThreshold: Number(item.minStockThreshold) || 0,
            targetStock: Number(item.targetStock) || 0,
            trackStock: item.trackStock === true,
            supplier: item.supplier || '',
            isActive: item.isActive !== false,
            lastLowStockAlertAt: item.lastLowStockAlertAt || null,
            productionRecipe: item.productionRecipe || undefined,
        };
    }

    async findAll(includeInactive = false) {
        const now = Date.now();
        if (this.cacheAll && (now - this.cacheAll.ts) < InventoryService.CACHE_TTL_MS) {
            return includeInactive ? this.cacheAll.data : this.cacheAll.data.filter((i: any) => i.isActive);
        }

        if (!this.inflightAll) {
            this.inflightAll = (async () => {
                const result = await this.tryPrisma(async () => {
                    const [dbItems, prodRecipes] = await Promise.all([
                        (this.prisma as any).inventoryItem.findMany({
                            select: {
                                id: true,
                                name: true,
                                category: true,
                                currentStock: true,
                                unit: true,
                                costPerUnit: true,
                                type: true,
                                role: true,
                                minStockThreshold: true,
                                targetStock: true,
                                trackStock: true,
                                supplier: true,
                                isActive: true,
                                lastLowStockAlertAt: true,
                            },
                            orderBy: { name: 'asc' },
                        }),
                        (this.prisma as any).recipe.findMany({
                            where: { outputItemId: { not: null } },
                            select: {
                                id: true,
                                name: true,
                                baseWeight: true,
                                outputItemId: true,
                                items: {
                                    select: {
                                        id: true,
                                        quantity: true,
                                        ingredientId: true,
                                        ingredient: {
                                            select: { id: true, name: true, unit: true, costPerUnit: true },
                                        },
                                    },
                                },
                            },
                        }),
                    ]);

                    const recipeByOutput = new Map<string, any>();
                    for (const rec of prodRecipes || []) {
                        if (rec.outputItemId) recipeByOutput.set(rec.outputItemId, rec);
                    }

                    return (dbItems || []).map((item: any) =>
                        this.mapToUi({
                            ...item,
                            productionRecipe: recipeByOutput.get(item.id),
                        }),
                    );
                });

                if (!result || !Array.isArray(result)) {
                    throw new InternalServerErrorException('Error al conectar con la base de datos');
                }

                this.cacheAll = { data: result, ts: Date.now() };
                return result;
            })().finally(() => {
                this.inflightAll = null;
            });
        }

        const all = await this.inflightAll;
        return includeInactive ? all : all.filter((i: any) => i.isActive);
    }

    async findOne(id: string) {
        const dbItem = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findUnique({
            where: { id },
            include: {
                productionRecipe: {
                    include: {
                        items: {
                            include: { ingredient: true }
                        }
                    }
                }
            }
        }));

        if (!dbItem) {
            throw new NotFoundException(`Item ${id} no encontrado en la base de datos`);
        }

        return this.mapToUi(dbItem);
    }

    async create(data: any) {
        const name = String(data.name || '').trim();
        if (!name) throw new BadRequestException('Ingresa el nombre del insumo');
        const category = String(data.category || 'GENERAL').trim().toUpperCase() || 'GENERAL';
        const initialStock = Math.max(0, parseFloat(data.currentStock) || 0);
        const initialCost = Math.max(0, parseFloat(data.costPerUnit) || 0);
        const dbItem = await this.tryPrisma<any>(() => (this.prisma as any).inventoryItem.create({
            data: {
                name,
                type: data.type || 'RAW',
                unit: data.unit || 'UN',
                category,
                currentStock: initialStock,
                costPerUnit: initialCost,
                role: data.role || 'BASE',
                minStockThreshold: data.minStockThreshold !== undefined ? Math.max(0, parseFloat(data.minStockThreshold) || 0) : 5,
                targetStock: data.targetStock !== undefined ? Math.max(0, parseFloat(data.targetStock) || 0) : 0,
                trackStock: data.trackStock === true,
                supplier: data.supplier ? String(data.supplier).trim() : null,
                isActive: true,
            }
        }));

        if (!dbItem) {
            throw new InternalServerErrorException('No se pudo crear el item en la base de datos');
        }

        if (initialCost > 0) {
            await this.tryPrisma(() => (this.prisma as any).stockMovement.create({
                data: {
                    inventoryItemId: dbItem.id,
                    quantity: initialStock,
                    unitCost: initialCost,
                    reason: initialStock > 0 ? 'RESTOCK' : 'PRICE_UPDATE',
                    note: `Precio inicial $${Math.round(initialCost).toLocaleString('es-CL')}`,
                },
            }));
        }

        this.invalidateCache();
        return this.mapToUi(dbItem);
    }

    async update(id: string, data: any, options?: { skipMovement?: boolean }) {
        // Leer stock y costo ANTES de la actualización
        let oldStock: number | null = null;
        let oldCost: number | null = null;
        if (!options?.skipMovement && (data.currentStock !== undefined || data.costPerUnit !== undefined)) {
            const oldItem: any = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findUnique({
                where: { id }, select: { currentStock: true, costPerUnit: true }
            }));
            oldStock = oldItem?.currentStock ?? 0;
            oldCost = oldItem?.costPerUnit ?? 0;
        }

        const dbResult = await this.tryPrisma(() => (this.prisma as any).inventoryItem.update({
            where: { id },
            data: {
                name: data.name !== undefined ? String(data.name).trim() : undefined,
                category: data.category !== undefined ? (String(data.category).trim().toUpperCase() || 'GENERAL') : undefined,
                costPerUnit: data.costPerUnit !== undefined ? parseFloat(data.costPerUnit) : undefined,
                currentStock: data.currentStock !== undefined ? parseFloat(data.currentStock) : undefined,
                role: data.role,
                type: data.type,
                unit: data.unit,
                minStockThreshold: data.minStockThreshold !== undefined ? parseFloat(data.minStockThreshold) : undefined,
                targetStock: data.targetStock !== undefined ? parseFloat(data.targetStock) : undefined,
                trackStock: data.trackStock !== undefined ? Boolean(data.trackStock) : undefined,
                supplier: data.supplier !== undefined ? (String(data.supplier).trim() || null) : undefined,
                isActive: data.isActive !== undefined ? Boolean(data.isActive) : undefined,
            },
            include: {
                productionRecipe: {
                    include: {
                        items: {
                            include: { ingredient: true }
                        }
                    }
                }
            }
        }));

        if (!dbResult) {
            throw new NotFoundException(`No se pudo actualizar el item ${id} (no existe o error DB)`);
        }

        // Log movement if currentStock changed (registrar DELTA, no absoluto)
        if (!options?.skipMovement && data.currentStock !== undefined && oldStock !== null) {
            const delta = parseFloat(data.currentStock) - oldStock;
            if (delta !== 0) {
                await this.tryPrisma(() => (this.prisma as any).stockMovement.create({
                    data: {
                        inventoryItemId: id,
                        quantity: delta,
                        reason: 'ADJUSTMENT',
                        note: data.note || 'Conteo / ajuste manual',
                        actorName: data.actorName || null,
                    }
                }));
            }
        }

        if (!options?.skipMovement && data.costPerUnit !== undefined && oldCost !== null) {
            const newCost = parseFloat(data.costPerUnit) || 0;
            if (newCost > 0 && Math.abs(newCost - oldCost) > 0.01) {
                await this.tryPrisma(() => (this.prisma as any).stockMovement.create({
                    data: {
                        inventoryItemId: id,
                        quantity: 0,
                        unitCost: newCost,
                        reason: 'PRICE_UPDATE',
                        note: `Cambio costo $${Math.round(oldCost).toLocaleString('es-CL')} -> $${Math.round(newCost).toLocaleString('es-CL')}`,
                    }
                }));
            }
        }

        this.invalidateCache();
        return this.mapToUi(dbResult);
    }

    async restock(id: string, quantity: number, unitCost: number, meta?: { note?: string; actorName?: string }) {
        const qty = Number(quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new BadRequestException('La cantidad a reponer debe ser mayor a 0');
        }
        const costNum = Number(unitCost);
        if (unitCost !== undefined && unitCost !== null && (!Number.isFinite(costNum) || costNum < 0)) {
            throw new BadRequestException('El costo unitario no puede ser negativo');
        }

        const item = await this.findOne(id);
        if (!item) throw new NotFoundException('Item no encontrado');

        const oldStock = (item.currentStock as number) || 0;
        const newStock = oldStock + qty;

        // Último precio de compra: si se ingresa un costo > 0, se usa como nuevo costo unitario
        const validCost = Number.isFinite(costNum) && costNum > 0 ? costNum : 0;
        const newCost = validCost > 0 ? validCost : (item.costPerUnit as number);

        const updated = await this.update(id, {
            currentStock: newStock,
            costPerUnit: newCost
        }, { skipMovement: true });

        await this.tryPrisma(() => (this.prisma as any).stockMovement.create({
            data: {
                inventoryItemId: id,
                quantity: qty,
                unitCost: validCost > 0 ? validCost : null,
                reason: 'RESTOCK',
                note: meta?.note || (validCost > 0 ? `Compra a $${Math.round(validCost).toLocaleString('es-CL')}` : 'Reposición de stock'),
                actorName: meta?.actorName || null,
            }
        }));

        return updated;
    }

    async getAlerts() {
        const criticalItems = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findMany({
            where: { isActive: true, currentStock: { lte: 10 } },
            take: 5,
            orderBy: { currentStock: 'asc' }
        }));

        if (!criticalItems || !Array.isArray(criticalItems) || (criticalItems as any[]).length === 0) {
            return [];
        }

        return (criticalItems as any[]).map((i: any) => ({
            id: i.id,
            itemName: i.name,
            date: new Date().toISOString(),
            diffPercent: 0,
            oldAvg: i.costPerUnit,
            currentStock: i.currentStock
        }));
    }

    // ─── CATEGORY MANAGEMENT ────────────────────────────────

    async renameCategory(oldName: string, newName: string) {
        if (!oldName || !newName) throw new NotFoundException('Debe especificar nombre antiguo y nuevo');
        const normalized = newName.trim().toUpperCase();

        const result = await this.tryPrisma(() => (this.prisma as any).inventoryItem.updateMany({
            where: { category: oldName },
            data: { category: normalized },
        }));

        if (!result) throw new InternalServerErrorException('Error al renombrar categoría');

        this.logger.log(`📝 CATEGORÍA RENOMBRADA: "${oldName}" → "${normalized}" — ${(result as any).count} items actualizados`);

        this.invalidateCache();
        return { success: true, oldName, newName: normalized, itemsUpdated: (result as any).count };
    }

    async deleteCategory(name: string, action: string = 'reassign') {
        if (!name) throw new NotFoundException('Debe especificar un nombre de categoría');

        const items = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findMany({
            where: { category: name },
            select: { id: true, name: true },
        }));

        const count = Array.isArray(items) ? items.length : 0;

        if (action === 'delete') {
            // Delete all stock movements first, then items
            const itemIds = (items as any[]).map((i: any) => i.id);
            await this.tryPrisma(() => (this.prisma as any).stockMovement.deleteMany({
                where: { inventoryItemId: { in: itemIds } },
            }));
            await this.tryPrisma(() => (this.prisma as any).inventoryItem.deleteMany({
                where: { category: name },
            }));
            this.logger.warn(`🗑️ CATEGORÍA ELIMINADA: "${name}" — ${count} items BORRADOS`);
        } else {
            // Reassign to GENERAL
            await this.tryPrisma(() => (this.prisma as any).inventoryItem.updateMany({
                where: { category: name },
                data: { category: 'GENERAL' },
            }));
            this.logger.log(`📦 CATEGORÍA ELIMINADA: "${name}" — ${count} items reasignados a GENERAL`);
        }

        this.invalidateCache();
        return { success: true, category: name, action, itemsAffected: count };
    }

    async delete(id: string) {
        // Verify the item exists first
        const item = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findUnique({
            where: { id },
            select: { id: true, name: true },
        }));
        if (!item) throw new NotFoundException(`Item ${id} no encontrado`);

        try {
            await this.prisma.$transaction(async (tx: any) => {
                // 1. Delete StockMovements
                await tx.stockMovement.deleteMany({ where: { inventoryItemId: id } });

                // 2. Delete RecipeItems where this item is an ingredient
                await tx.recipeItem.deleteMany({ where: { ingredientId: id } });

                // 3. Unlink ModifierOptions (set inventoryItemId to null instead of deleting)
                await tx.modifierOption.updateMany({
                    where: { inventoryItemId: id },
                    data: { inventoryItemId: null },
                });

                // 4. Delete productionRecipe (Recipe + its RecipeItems) if this item is an output
                const productionRecipe = await tx.recipe.findFirst({
                    where: { outputItemId: id },
                    select: { id: true },
                });
                if (productionRecipe) {
                    await tx.recipeItem.deleteMany({ where: { recipeId: productionRecipe.id } });
                    await tx.modifierOption.updateMany({
                        where: { recipeId: productionRecipe.id },
                        data: { recipeId: null },
                    });
                    await tx.recipe.delete({ where: { id: productionRecipe.id } });
                }

                // 5. Finally delete the inventory item
                await tx.inventoryItem.delete({ where: { id } });
            });

            this.logger.warn(`🗑️ ITEM ELIMINADO: "${(item as any).name}" (${id})`);
            this.invalidateCache();
            return { success: true };
        } catch (e) {
            this.logger.error(`Error al eliminar item ${id}: ${e.message}`);
            throw new InternalServerErrorException(`No se pudo eliminar el item ${id}: ${e.message}`);
        }
    }

    async forceSeed() {
        this.logger.warn('MANUAL SEED TRIGGERED - SYNCING FROM SEED FILE');
        let count = 0;

        for (const item of INVENTORY_SEED) {
            try {
                const existing = await (this.prisma as any).inventoryItem.findFirst({
                    where: { name: { equals: item.name, mode: 'insensitive' } }
                });

                if (existing) {
                    await (this.prisma as any).inventoryItem.update({
                        where: { id: existing.id },
                        data: {
                            costPerUnit: item.costPerUnit,
                            role: item.role,
                            type: item.type,
                            unit: item.unit
                        }
                    });
                } else {
                    await (this.prisma as any).inventoryItem.create({
                        data: {
                            name: item.name,
                            unit: item.unit,
                            costPerUnit: item.costPerUnit,
                            role: item.role || 'BASE',
                            type: item.type || 'RAW',
                            currentStock: item.currentStock || 0
                        }
                    });
                    count++;
                }
            } catch (e) {
                this.logger.error(`Error syncing item ${item.name}: ${e.message}`);
            }
        }

        this.invalidateCache();
        return { success: true, seededCount: count };
    }

    async fixRecipes() {
        return this.forceSeed();
    }

    // ─── MERMA / WASTE ──────────────────────────────────────

    /**
     * Registra pérdida/merma de un ingrediente.
     * Razones válidas: EXPIRED, DAMAGED, OVERPRODUCTION, SPILL, OTHER
     */
    async registerWaste(id: string, quantity: number, reason: string, note?: string) {
        const item = await this.findOne(id);
        if (!item) throw new NotFoundException('Ingrediente no encontrado');

        const qty = Number(quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new BadRequestException('La cantidad de merma debe ser positiva');
        }

        const validReasons = ['EXPIRED', 'DAMAGED', 'OVERPRODUCTION', 'SPILL', 'OTHER'];
        if (!validReasons.includes(reason)) {
            reason = 'OTHER';
        }

        const oldStock = Number(item.currentStock) || 0;
        const newStock = Math.max(0, oldStock - qty);
        const wasteCost = qty * (Number(item.costPerUnit) || 0);

        // Descontar stock
        await this.tryPrisma(() => (this.prisma as any).inventoryItem.update({
            where: { id },
            data: { currentStock: newStock },
        }));

        // Registrar movimiento
        await this.tryPrisma(() => (this.prisma as any).stockMovement.create({
            data: {
                inventoryItemId: id,
                quantity: -qty,
                reason: `WASTE_${reason}`,
                note: note || `Merma (${reason})`,
            },
        }));

        this.logger.warn(`🗑️ MERMA: ${item.name} — ${qty} ${item.unit} (${reason}) — Pérdida: $${Math.round(wasteCost)}`);

        this.invalidateCache();
        return {
            success: true,
            item: item.name,
            quantityLost: qty,
            reason,
            note,
            previousStock: oldStock,
            newStock,
            estimatedLoss: Math.round(wasteCost),
        };
    }

    // ─── PRODUCCIÓN DE SUB-RECETA ───────────────────────────

    /**
     * Produce un item PREPARED (ej: Leche de Tigre) descontando sus ingredientes base.
     * El item debe tener una productionRecipe asociada.
     */
    async produceSubRecipe(id: string, batches: number = 1) {
        const batchCount = Number(batches);
        if (!Number.isFinite(batchCount) || batchCount <= 0) {
            throw new BadRequestException('La cantidad de tandas debe ser mayor a 0');
        }

        const item: any = await this.tryPrisma(() => (this.prisma as any).inventoryItem.findUnique({
            where: { id },
            include: {
                productionRecipe: {
                    include: {
                        items: { include: { ingredient: true } },
                    },
                },
            },
        }));

        if (!item) throw new NotFoundException('Item no encontrado');
        if (!item.productionRecipe) {
            throw new NotFoundException(`"${item.name}" no tiene receta de producción asociada`);
        }

        const recipe = item.productionRecipe;
        if (!recipe.items || recipe.items.length === 0) {
            throw new BadRequestException(`"${item.name}" aún no tiene ingredientes en su receta. Edita la fórmula primero.`);
        }
        const deductions: { name: string; qty: number; unit: string }[] = [];
        const yieldPerBatch = Number(recipe.baseWeight) || 1;
        const totalProduced = yieldPerBatch * batchCount;

        await this.prisma.$transaction(async (tx: any) => {
            // Descontar ingredientes base
            for (const recipeItem of recipe.items) {
                const totalQty = Number(recipeItem.quantity) * batchCount;
                const ingredient = recipeItem.ingredient;

                await tx.inventoryItem.update({
                    where: { id: ingredient.id },
                    data: { currentStock: { decrement: totalQty } },
                });

                await tx.stockMovement.create({
                    data: {
                        inventoryItemId: ingredient.id,
                        quantity: -totalQty,
                        reason: 'PRODUCTION',
                        referenceId: item.id,
                        note: `Insumo para producir ${item.name} (${totalProduced} ${item.unit})`,
                    },
                });

                deductions.push({ name: ingredient.name, qty: totalQty, unit: ingredient.unit });
            }

            // Incrementar stock del item producido
            await tx.inventoryItem.update({
                where: { id },
                data: { currentStock: { increment: totalProduced } },
            });

            await tx.stockMovement.create({
                data: {
                    inventoryItemId: id,
                    quantity: totalProduced,
                    reason: 'PRODUCTION',
                    referenceId: item.id,
                    note: `Producción: ${batchCount} lote(s) = +${totalProduced} ${item.unit}`,
                },
            });
        });

        this.logger.log(`🏭 PRODUCCIÓN: ${item.name} x${batchCount} — +${totalProduced} ${item.unit}`);

        this.invalidateCache();
        return {
            success: true,
            produced: item.name,
            batches: batchCount,
            totalProduced,
            unit: item.unit,
            ingredientsUsed: deductions,
        };
    }

    async savePreparationFormula(
        id: string,
        dto: { baseWeight?: number; items?: { ingredientId: string; quantity: number; unit?: string; role?: string }[] },
    ) {
        const item: any = await (this.prisma as any).inventoryItem.findUnique({ where: { id } });
        if (!item) throw new NotFoundException('Preparación no encontrada');

        const inputs = Array.isArray(dto.items) ? dto.items : [];
        const ingIds = [...new Set(inputs.map((i) => i.ingredientId).filter(Boolean))];
        const ingredients = ingIds.length
            ? await (this.prisma as any).inventoryItem.findMany({ where: { id: { in: ingIds } } })
            : [];
        const byId = new Map<string, any>(ingredients.map((g: any) => [g.id, g]));

        const preparedItems: { ingredientId: string; quantity: number; role: string }[] = [];
        for (const row of inputs) {
            const ing = byId.get(row.ingredientId);
            if (!ing) throw new BadRequestException(`Ingrediente no encontrado: ${row.ingredientId}`);
            if (ing.id === item.id) {
                throw new BadRequestException(`Una preparación no puede incluirse a sí misma (${item.name})`);
            }
            const qty = convertToInventoryUnit(row.quantity, row.unit, ing.unit);
            if (qty > 0) {
                preparedItems.push({ ingredientId: ing.id, quantity: qty, role: row.role || 'BASE' });
            }
        }

        const baseWeight = Math.max(0.01, Number(dto.baseWeight) || 1);

        await (this.prisma as any).$transaction(async (tx: any) => {
            if (item.type !== 'PREPARATION') {
                await tx.inventoryItem.update({
                    where: { id: item.id },
                    data: { type: 'PREPARATION' },
                });
            }

            const existingRecipe = await tx.recipe.findUnique({ where: { outputItemId: item.id } });
            let recipeId: string;
            if (existingRecipe) {
                recipeId = existingRecipe.id;
                await tx.recipe.update({ where: { id: recipeId }, data: { name: item.name, baseWeight } });
                await tx.recipeItem.deleteMany({ where: { recipeId } });
            } else {
                const created = await tx.recipe.create({
                    data: { name: item.name, baseWeight, outputItemId: item.id },
                });
                recipeId = created.id;
            }

            if (preparedItems.length > 0) {
                await tx.recipeItem.createMany({
                    data: preparedItems.map((pi) => ({ ...pi, recipeId })),
                });
            }
        });

        this.invalidateCache();
        return this.findOne(item.id);
    }

    // ─── HISTORIAL DE MOVIMIENTOS ────────────────────────────

    async getMovements(itemId: string, limit: number = 50) {
        const movements = await this.tryPrisma(() => (this.prisma as any).stockMovement.findMany({
            where: { inventoryItemId: itemId },
            orderBy: { createdAt: 'desc' },
            take: limit,
        }));

        return movements || [];
    }

    async getPriceHistory(itemId: string, days: number = 30) {
        const item = await this.findOne(itemId);
        if (!item) throw new NotFoundException(`Item ${itemId} no encontrado`);
        const since = new Date(Date.now() - Math.max(1, Math.min(365, days)) * 24 * 3600_000);
        const rows = await this.tryPrisma<any[]>(() => (this.prisma as any).stockMovement.findMany({
            where: {
                inventoryItemId: itemId,
                unitCost: { gt: 0 },
                createdAt: { gte: since },
            },
            orderBy: { createdAt: 'asc' },
            select: { id: true, unitCost: true, quantity: true, reason: true, note: true, createdAt: true },
        }));

        const points = (Array.isArray(rows) ? rows : []).map((r: any) => ({
            id: r.id,
            date: r.createdAt,
            label: new Date(r.createdAt).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' }),
            unitCost: Number(r.unitCost),
            reason: r.reason,
            note: r.note || '',
        }));

        const currentCost = Number(item.costPerUnit) || 0;
        const firstCost = points.length > 0 ? points[0].unitCost : currentCost;
        const prevCost = points.length > 1 ? points[points.length - 2].unitCost : firstCost;
        const lastCost = points.length > 0 ? points[points.length - 1].unitCost : currentCost;
        const changePct = prevCost > 0 ? Math.round(((lastCost - prevCost) / prevCost) * 1000) / 10 : 0;

        return {
            itemId,
            name: item.name,
            unit: item.unit,
            currentCost,
            changePct,
            points: points.length > 0
                ? points
                : (currentCost > 0
                    ? [{ id: 'current', date: new Date().toISOString(), label: 'Hoy', unitCost: currentCost, reason: 'CURRENT', note: 'Costo actual' }]
                    : []),
        };
    }

    async getAllMovements(limit: number = 100, reason?: string) {
        const where: any = {};
        if (reason) {
            where.reason = { startsWith: reason };
        }

        const movements = await this.tryPrisma<any[]>(() => (this.prisma as any).stockMovement.findMany({
            where,
            include: {
                item: { select: { name: true, unit: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: limit,
        }));

        return (Array.isArray(movements) ? movements : []).map((m: any) => ({
            ...m,
            inventoryItem: m.item || null,
        }));
    }
}
