import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { isStrictInventoryEnabled } from '../config/flags';
import { resolveModifierRole } from '@lomasrico/shared-types';
import { parseWeightGramsFromLabel } from '../inventory-v2/consumption-engine.service';

/**
 * AvailabilityService — Calcula la disponibilidad dinámica de productos
 * basándose en el stock actual de inventario y las recetas de cada producto.
 * 
 * Flujo: Inventario (stock) → Recetas (ingredientes) → maxQuantity por producto
 * 
 * Cache en memoria con TTL de 15 segundos, invalidado por ventas y restocks.
 */

export interface ProductAvailability {
    productId: string;
    maxQuantity: number;       // Cuántas unidades máx se pueden producir
    available: boolean;         // ¿Se puede vender al menos 1?
    stockAlert?: string;        // Alerta legible para el POS (ej: "Quedan 3")
    bottleneck?: string;        // Nombre del ingrediente limitante
    ingredients?: {             // Detalle de ingredientes (para debug/admin)
        name: string;
        required: number;
        available: number;
        maxUnits: number;
    }[];
}

export interface ModifierOptionAvailability {
    optionId: string;
    available: boolean;
    maxQuantity: number;
    bottleneck?: string;
}

interface CacheEntry {
    data: Map<string, ProductAvailability>;
    strict: boolean;
    timestamp: number;
}

@Injectable()
export class AvailabilityService {
    private readonly logger = new Logger(AvailabilityService.name);
    private cache: CacheEntry | null = null;
    private readonly CACHE_TTL_MS = 15_000; // 15 segundos

    constructor(private prisma: PrismaService) {}

    /**
     * Invalida el cache. Llamar después de ventas, restocks o ajustes de inventario.
     */
    invalidateCache() {
        this.cache = null;
        this.logger.debug('🔄 Availability cache invalidated');
    }

    /**
     * Calcula la disponibilidad de TODOS los productos activos.
     * Devuelve un Map<productId, ProductAvailability>.
     */
    async calculateAll(): Promise<Map<string, ProductAvailability>> {
        const strict = await isStrictInventoryEnabled(this.prisma);

        // Verificar cache
        if (this.cache && this.cache.strict === strict && (Date.now() - this.cache.timestamp) < this.CACHE_TTL_MS) {
            return this.cache.data;
        }

        if (!strict) {
            const products = await this.prisma.sellingProduct.findMany({
                where: { isActive: true },
                select: { id: true },
            });
            const result = new Map<string, ProductAvailability>();
            for (const product of products) {
                result.set(product.id, {
                    productId: product.id,
                    maxQuantity: 999,
                    available: true,
                });
            }
            this.cache = { data: result, strict, timestamp: Date.now() };
            return result;
        }

        const startTime = Date.now();

        // 1. Obtener todo el inventario y reglas V2 de una vez
        const [allInventory, v2Rules, products] = await Promise.all([
            this.prisma.inventoryItem.findMany({
                select: { id: true, name: true, currentStock: true, unit: true, trackStock: true, isActive: true },
            }),
            (this.prisma as any).consumptionRule.findMany({
                where: { sellingProductId: { not: null } },
                include: { items: true, products: true },
            }),
            this.prisma.sellingProduct.findMany({
                where: { isActive: true },
                select: {
                    id: true,
                    name: true,
                    productModifiers: {
                        select: {
                            modifierGroup: {
                                select: {
                                    name: true,
                                    displayName: true,
                                    role: true,
                                    options: { where: { isActive: true }, select: { name: true } },
                                },
                            },
                        },
                    },
                    recipe: {
                        select: {
                            baseWeight: true,
                            items: {
                                select: {
                                    ingredientId: true,
                                    quantity: true,
                                    role: true,
                                    ingredient: { select: { name: true, unit: true } },
                                },
                            },
                        },
                    },
                },
            }),
        ]);

        const stockMap = new Map(allInventory.map(i => [i.id, {
            name: i.name,
            stock: Number(i.currentStock),
            unit: i.unit,
            trackStock: i.isActive !== false && i.trackStock === true,
        }]));

        // Agrupar reglas V2 por producto (BASE / BASE_CEVICHE + tamaños SIZE_WEIGHT)
        const v2BaseByProduct = new Map<string, any>();
        const v2MinSizeByProduct = new Map<string, number>();
        for (const r of v2Rules) {
            if (!r.sellingProductId) continue;
            if ((r.kind === 'BASE' || r.kind === 'BASE_CEVICHE') && !r.modifierOptionId) {
                v2BaseByProduct.set(r.sellingProductId, r);
            } else if (r.kind === 'SIZE_WEIGHT' && Number(r.weightGrams) > 0) {
                const prev = v2MinSizeByProduct.get(r.sellingProductId);
                const w = Number(r.weightGrams);
                if (!prev || w < prev) v2MinSizeByProduct.set(r.sellingProductId, w);
            }
        }

        const result = new Map<string, ProductAvailability>();

        for (const product of products) {
            const v2Rule = v2BaseByProduct.get(product.id);
            const directItems = Array.isArray(v2Rule?.items) ? v2Rule.items : [];
            const includedProducts = Array.isArray(v2Rule?.products) ? v2Rule.products : [];
            if (v2Rule && (directItems.length > 0 || includedProducts.length > 0)) {
                let minSizeW = v2MinSizeByProduct.get(product.id);
                if (!minSizeW) {
                    for (const pm of (product as any).productModifiers || []) {
                        const mg = pm.modifierGroup;
                        if (!mg) continue;
                        const role = resolveModifierRole(mg.name, mg.displayName, mg.role);
                        if (role !== 'SIZE' && role !== 'PORTION') continue;
                        for (const opt of mg.options || []) {
                            const w = parseWeightGramsFromLabel(opt.name);
                            if (w && (!minSizeW || w < minSizeW)) minSizeW = w;
                        }
                    }
                }
                const scale = v2Rule.weightGrams > 0 && minSizeW ? minSizeW / v2Rule.weightGrams : 1;
                const combinedByInv = new Map<string, number>();
                for (const it of directItems) {
                    const q = (Number(it.quantity) || 0) * scale;
                    if (q > 0) combinedByInv.set(it.inventoryItemId, (combinedByInv.get(it.inventoryItemId) || 0) + q);
                }
                for (const rp of includedProducts) {
                    const compRule = v2BaseByProduct.get(rp.componentProductId);
                    if (!compRule || !Array.isArray(compRule.items)) continue;
                    const compBaseW = Number(compRule.weightGrams) || 0;
                    const targetCompW = Number(rp.weightGrams) || 0;
                    const compScale = targetCompW > 0 && compBaseW > 0 ? targetCompW / compBaseW : 1;
                    const compQty = Math.max(0.01, Number(rp.quantity) || 1);
                    for (const ci of compRule.items) {
                        const q = (Number(ci.quantity) || 0) * compScale * compQty;
                        if (q > 0) combinedByInv.set(ci.inventoryItemId, (combinedByInv.get(ci.inventoryItemId) || 0) + q);
                    }
                }
                const combinedItems = [...combinedByInv.entries()].map(([inventoryItemId, quantity]) => ({
                    inventoryItemId,
                    quantity,
                }));
                result.set(product.id, this.calculateFromV2Rule(product.id, combinedItems, 1, stockMap));
            } else {
                const availability = await this.calculateForProduct(product, stockMap, true);
                result.set(product.id, availability);
            }
        }

        // Guardar en cache
        this.cache = { data: result, strict, timestamp: Date.now() };

        const elapsed = Date.now() - startTime;
        this.logger.log(`📊 Availability calculated for ${products.length} products in ${elapsed}ms`);

        return result;
    }

    private calculateFromV2Rule(
        productId: string,
        ruleItems: { inventoryItemId: string; quantity: number }[],
        scale: number,
        stockMap: Map<string, { name: string; stock: number; unit: string; trackStock: boolean }>,
    ): ProductAvailability {
        let minUnits = Infinity;
        let bottleneckName = '';
        const ingredientDetails: ProductAvailability['ingredients'] = [];

        for (const ri of ruleItems) {
            const invItem = stockMap.get(ri.inventoryItemId);
            if (!invItem || !invItem.trackStock) continue;
            const required = (Number(ri.quantity) || 0) * scale;
            if (required <= 0) continue;

            const maxFromThis = Math.max(0, Math.floor(invItem.stock / required));
            ingredientDetails.push({
                name: invItem.name,
                required,
                available: invItem.stock,
                maxUnits: maxFromThis,
            });
            if (maxFromThis < minUnits) {
                minUnits = maxFromThis;
                bottleneckName = invItem.name;
            }
        }

        if (minUnits === Infinity) minUnits = 999;

        let stockAlert: string | undefined;
        if (minUnits === 0) stockAlert = '🔴 AGOTADO';
        else if (minUnits <= 3) stockAlert = `🟠 ¡Últim${minUnits === 1 ? 'o' : 'os'} ${minUnits}!`;
        else if (minUnits <= 10) stockAlert = `🟡 Quedan ${minUnits}`;

        return {
            productId,
            maxQuantity: minUnits,
            available: minUnits > 0,
            stockAlert,
            bottleneck: minUnits <= 10 ? bottleneckName : undefined,
            ingredients: ingredientDetails,
        };
    }

    /**
     * Calcula la disponibilidad de UN producto específico.
     */
    async calculateForProduct(
        product: {
            id: string;
            name: string;
            recipe?: {
                baseWeight: number;
                items: {
                    ingredientId: string;
                    quantity: number;
                    role: string;
                    ingredient: { name: string; unit: string };
                }[];
            } | null;
        },
        stockMap?: Map<string, { name: string; stock: number; unit: string; trackStock: boolean }>,
        forceStrict?: boolean,
    ): Promise<ProductAvailability> {
        const strict = forceStrict ?? await isStrictInventoryEnabled(this.prisma);
        if (!strict) {
            return { productId: product.id, maxQuantity: 999, available: true };
        }
        // Productos sin receta (ej: Coca-Cola, RETAIL, o platos sin ficha aún) → siempre disponibles
        if (!product.recipe || product.recipe.items.length === 0) {
            return {
                productId: product.id,
                maxQuantity: 999,
                available: true,
                stockAlert: undefined,
                bottleneck: undefined
            };
        }

        // Si no tenemos el mapa de stock, cargamos lo necesario
        if (!stockMap) {
            const ingredientIds = product.recipe.items.map(i => i.ingredientId);
            const items = await this.prisma.inventoryItem.findMany({
                where: { id: { in: ingredientIds } },
                select: { id: true, name: true, currentStock: true, unit: true, trackStock: true }
            });
            stockMap = new Map(items.map(i => [i.id, {
                name: i.name,
                stock: Number(i.currentStock),
                unit: i.unit,
                trackStock: i.trackStock === true,
            }]));
        }

        let minUnits = Infinity;
        let bottleneckName = '';
        const ingredientDetails: ProductAvailability['ingredients'] = [];

        for (const recipeItem of product.recipe.items) {
            const invItem = stockMap.get(recipeItem.ingredientId);
            if (!invItem || !invItem.trackStock) continue;

            const requiredPerUnit = recipeItem.quantity;
            if (requiredPerUnit <= 0) continue; // Ingrediente con cantidad 0 no limita

            // Normalizar unidades: si la receta usa G y el inventario usa KG
            let availableStock = invItem.stock;
            const recipeUnit = (recipeItem.ingredient?.unit || '').toUpperCase();
            const invUnit = invItem.unit.toUpperCase();

            // Convertir: si receta pide en G pero inventario está en KG
            if ((recipeUnit === 'G' || recipeUnit === 'ML') && (invUnit === 'KG' || invUnit === 'LT')) {
                availableStock = availableStock * 1000; // KG → G
            } else if ((recipeUnit === 'KG' || recipeUnit === 'LT') && (invUnit === 'G' || invUnit === 'ML')) {
                availableStock = availableStock / 1000; // G → KG
            }

            const maxUnitsFromThis = Math.max(0, Math.floor(availableStock / requiredPerUnit));

            ingredientDetails.push({
                name: invItem.name,
                required: requiredPerUnit,
                available: availableStock,
                maxUnits: maxUnitsFromThis
            });

            if (maxUnitsFromThis < minUnits) {
                minUnits = maxUnitsFromThis;
                bottleneckName = invItem.name;
            }
        }

        // Si no se encontró ningún ingrediente limitante, es Infinity
        if (minUnits === Infinity) minUnits = 999;

        // Generar alerta para el POS
        let stockAlert: string | undefined;
        if (minUnits === 0) {
            stockAlert = '🔴 AGOTADO';
        } else if (minUnits <= 3) {
            stockAlert = `🟠 ¡Últim${minUnits === 1 ? 'o' : 'os'} ${minUnits}!`;
        } else if (minUnits <= 10) {
            stockAlert = `🟡 Quedan ${minUnits}`;
        }

        return {
            productId: product.id,
            maxQuantity: minUnits,
            available: minUnits > 0,
            stockAlert,
            bottleneck: minUnits <= 10 ? bottleneckName : undefined,
            ingredients: ingredientDetails
        };
    }

    /**
     * Obtiene un resumen rápido de disponibilidad para el dashboard/alertas
     */
    async getAlertSummary(): Promise<{
        totalProducts: number;
        available: number;
        outOfStock: number;
        lowStock: { name: string; maxQuantity: number; bottleneck: string }[];
    }> {
        const availabilityMap = await this.calculateAll();
        
        const products = await this.prisma.sellingProduct.findMany({
            where: { isActive: true },
            select: { id: true, name: true }
        });

        const productNameMap = new Map(products.map(p => [p.id, p.name]));

        let available = 0;
        let outOfStock = 0;
        const lowStock: { name: string; maxQuantity: number; bottleneck: string }[] = [];

        for (const [productId, avail] of availabilityMap) {
            if (avail.available) {
                available++;
                if (avail.maxQuantity <= 5) {
                    lowStock.push({
                        name: productNameMap.get(productId) || 'Unknown',
                        maxQuantity: avail.maxQuantity,
                        bottleneck: avail.bottleneck || ''
                    });
                }
            } else {
                outOfStock++;
                lowStock.push({
                    name: productNameMap.get(productId) || 'Unknown',
                    maxQuantity: 0,
                    bottleneck: avail.bottleneck || ''
                });
            }
        }

        // Ordenar: primero agotados, luego por menor stock
        lowStock.sort((a, b) => a.maxQuantity - b.maxQuantity);

        return {
            totalProducts: availabilityMap.size,
            available,
            outOfStock,
            lowStock: lowStock.slice(0, 15) // Top 15 alertas
        };
    }

    /**
     * Calcula la disponibilidad de TODAS las opciones de modificadores.
     * Soporta 2 modos de vinculación:
     *   1. inventoryItemId → chequeo directo de stock del ítem (ej: Salmón, Camarón, Monster)
     *   2. recipeId → chequeo de todos los ingredientes de la receta vinculada
     */
    async calculateModifierOptionsAvailability(
        stockMap?: Map<string, { name: string; stock: number; unit: string; trackStock: boolean }>
    ): Promise<Map<string, ModifierOptionAvailability>> {
        const result = new Map<string, ModifierOptionAvailability>();
        if (!(await isStrictInventoryEnabled(this.prisma))) {
            return result;
        }

        // Cargar stock si no se proporcionó
        if (!stockMap) {
            const allInventory = await this.prisma.inventoryItem.findMany({
                select: { id: true, name: true, currentStock: true, unit: true, trackStock: true, isActive: true }
            });
            stockMap = new Map(allInventory.map(i => [i.id, {
                name: i.name,
                stock: Number(i.currentStock),
                unit: i.unit,
                trackStock: i.isActive !== false && i.trackStock === true,
            }]));
        }

        // Obtener opciones que tienen receta O inventario vinculado
        const modifierOptions = await this.prisma.modifierOption.findMany({
            where: {
                isActive: true,
                OR: [
                    { recipeId: { not: null } },
                    { inventoryItemId: { not: null } }
                ]
            },
            include: {
                recipe: {
                    include: {
                        items: {
                            include: { ingredient: { select: { name: true, unit: true } } }
                        }
                    }
                }
            }
        });

        for (const option of modifierOptions) {
            // MODO 1: Enlace directo a inventario (proteínas, retail, salsas, etc.)
            if (option.inventoryItemId) {
                const invItem = stockMap.get(option.inventoryItemId);
                if (!invItem) {
                    result.set(option.id, {
                        optionId: option.id,
                        available: true,
                        maxQuantity: 999,
                    });
                    continue;
                }
                if (!invItem.trackStock) {
                    result.set(option.id, {
                        optionId: option.id,
                        available: true,
                        maxQuantity: 999,
                    });
                    continue;
                }

                const isWeightOrVol = invItem.unit === 'KG' || invItem.unit === 'LT';
                const stockAvailable = invItem.stock <= 0
                    ? 0
                    : isWeightOrVol
                      ? Math.max(1, Math.floor(invItem.stock / 0.1))
                      : Math.floor(invItem.stock);
                result.set(option.id, {
                    optionId: option.id,
                    available: invItem.stock > 0,
                    maxQuantity: stockAvailable,
                    bottleneck: invItem.stock <= 5 ? invItem.name : undefined
                });
                continue;
            }

            // MODO 2: Receta vinculada (para opciones con BOM complejo)
            if (!option.recipe || option.recipe.items.length === 0) {
                result.set(option.id, {
                    optionId: option.id,
                    available: true,
                    maxQuantity: 999
                });
                continue;
            }

            let minUnits = Infinity;
            let bottleneckName = '';

            for (const recipeItem of option.recipe.items) {
                const invItem = stockMap.get(recipeItem.ingredientId);
                if (!invItem || !invItem.trackStock) continue;

                const requiredPerUnit = recipeItem.quantity;
                if (requiredPerUnit <= 0) continue;

                let availableStock = invItem.stock;
                const invUnit = invItem.unit.toUpperCase();
                const recipeUnit = (recipeItem.ingredient?.unit || '').toUpperCase();

                if ((recipeUnit === 'G' || recipeUnit === 'ML') && (invUnit === 'KG' || invUnit === 'LT')) {
                    availableStock = availableStock * 1000;
                } else if ((recipeUnit === 'KG' || recipeUnit === 'LT') && (invUnit === 'G' || invUnit === 'ML')) {
                    availableStock = availableStock / 1000;
                }

                const maxFromThis = Math.max(0, Math.floor(availableStock / requiredPerUnit));
                if (maxFromThis < minUnits) {
                    minUnits = maxFromThis;
                    bottleneckName = invItem.name;
                }
            }

            if (minUnits === Infinity) minUnits = 999;

            result.set(option.id, {
                optionId: option.id,
                available: minUnits > 0,
                maxQuantity: minUnits,
                bottleneck: minUnits <= 5 ? bottleneckName : undefined
            });
        }

        // Verificar también reglas V2 de opción (OPTION_ITEMS)
        const v2OptionRules: any[] = await (this.prisma as any).consumptionRule.findMany({
            where: { modifierOptionId: { not: null }, kind: 'OPTION_ITEMS' },
            include: { items: true },
        });
        for (const r of v2OptionRules) {
            if (!r.modifierOptionId || !Array.isArray(r.items) || r.items.length === 0) continue;
            let minUnits = Infinity;
            let bottleneckName = '';
            for (const ri of r.items) {
                const invItem = stockMap.get(ri.inventoryItemId);
                if (!invItem || !invItem.trackStock) continue;
                const req = Number(ri.quantity) || 0;
                if (req <= 0) continue;
                const maxFromThis = Math.max(0, Math.floor(invItem.stock / req));
                if (maxFromThis < minUnits) {
                    minUnits = maxFromThis;
                    bottleneckName = invItem.name;
                }
            }
            if (minUnits === Infinity) continue;
            const prev = result.get(r.modifierOptionId);
            if (!prev || minUnits < prev.maxQuantity) {
                result.set(r.modifierOptionId, {
                    optionId: r.modifierOptionId,
                    available: minUnits > 0,
                    maxQuantity: minUnits,
                    bottleneck: minUnits <= 5 ? bottleneckName : undefined,
                });
            }
        }

        const directCount = modifierOptions.filter(o => o.inventoryItemId).length;
        const recipeCount = modifierOptions.filter(o => !o.inventoryItemId && o.recipeId).length;
        this.logger.debug(`📊 Modifier availability: ${result.size} options checked (${directCount} direct, ${recipeCount} recipe-based, ${v2OptionRules.length} V2 rules)`);
        return result;
    }
}
