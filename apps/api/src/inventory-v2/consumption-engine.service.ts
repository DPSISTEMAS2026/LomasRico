import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { CEVICHE_RULES } from './ceviche-rules';
import { cleanModifierLabel } from '../common/clean-label';
import { resolveModifierRole } from '@lomasrico/shared-types';

export interface RuleItemInput {
    inventoryItemId: string;
    quantity: number;
    unit?: string; // G | KG | ML | LT | UN
    role?: string;
    omitIfNoVeggies?: boolean;
}

export interface RuleProductInput {
    componentProductId: string;
    quantity: number;
    weightGrams?: number | null;
}

export function isPromoCategory(category?: string | null): boolean {
    const c = String(category || '').trim();
    return /promo|combo/i.test(c) && !/roll/i.test(c);
}

export interface ResolvedConsumptionItem {
    inventoryItemId: string;
    name: string;
    quantity: number;
    unit: string;
    role: string;
    costPerUnit: number;
    subtotal: number;
    trackStock: boolean;
    source: 'BASE' | 'SIZE_PROTEIN' | 'OPTION';
}

export interface ConsumptionResolution {
    items: ResolvedConsumptionItem[];
    totalCost: number;
    multiplierApplied: number;
    warnings: string[];
    hasAnyRule: boolean;
}

export function parseWeightGramsFromLabel(label?: string | null): number | null {
    const text = String(label || '').trim();
    if (!text || /[$x×]|piezas?|pzs?|ml|cc|lt|litro/i.test(text)) return null;
    const kgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilo|kilos)\b/i);
    if (kgMatch) {
        const val = Number(kgMatch[1].replace(',', '.'));
        return Number.isFinite(val) && val > 0 ? Math.round(val * 1000) : null;
    }
    const gExplicit = text.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos?)\b/i);
    if (gExplicit) {
        const val = Number(gExplicit[1].replace(',', '.'));
        return Number.isFinite(val) && val > 0 ? Math.round(val) : null;
    }
    const bare = text.match(/\b(\d{2,4})\b/);
    if (bare) {
        const val = Number(bare[1]);
        if (val >= 50 && val <= 5000) return val;
    }
    return null;
}

/**
 * Convierte una cantidad ingresada en UI (ej: 350 G, 200 ML, 2 UN)
 * a la unidad base del InventoryItem (KG, LT, UN), validando compatibilidad.
 */
export function convertToInventoryUnit(qty: number, inputUnit: string | undefined, inventoryUnit: string): number {
    const amount = Number(qty) || 0;
    if (amount <= 0) return 0;
    const from = (inputUnit || inventoryUnit || 'UN').toUpperCase();
    const to = (inventoryUnit || 'UN').toUpperCase();

    if (to === 'KG') {
        if (from === 'KG') return amount;
        if (from === 'G' || from === 'GR' || from === 'GRAMOS') return amount / 1000;
        throw new BadRequestException(`Unidad "${from}" incompatible con insumo en KG`);
    }
    if (to === 'LT') {
        if (from === 'LT' || from === 'L') return amount;
        if (from === 'ML' || from === 'CC') return amount / 1000;
        throw new BadRequestException(`Unidad "${from}" incompatible con insumo en LT`);
    }
    if (to === 'UN') {
        if (from === 'UN') return amount;
        throw new BadRequestException(`El insumo está en UN (unidad); cámbialo a KG/LT en Insumos para medir en ${from}`);
    }
    return amount;
}

/**
 * Calcula el costo real de un InventoryItem, expandiendo el costo si es PREPARATION
 * con receta de producción cuando su costPerUnit almacenado sea 0.
 */
function effectiveUnitCost(item: any): number {
    const direct = Number(item?.costPerUnit) || 0;
    if (direct > 0) return direct;
    if (item?.type === 'PREPARATION' && item?.productionRecipe?.items?.length) {
        const total = item.productionRecipe.items.reduce(
            (sum: number, ri: any) => sum + (Number(ri.quantity) || 0) * (Number(ri.ingredient?.costPerUnit) || 0),
            0,
        );
        const yieldQty = Number(item.productionRecipe.baseWeight) || 1;
        return yieldQty > 0 ? total / yieldQty : 0;
    }
    return 0;
}

const INVENTORY_COST_SELECT = {
    id: true,
    name: true,
    unit: true,
    role: true,
    trackStock: true,
    type: true,
    costPerUnit: true,
    productionRecipe: {
        select: {
            baseWeight: true,
            items: {
                select: {
                    quantity: true,
                    ingredient: { select: { costPerUnit: true } },
                },
            },
        },
    },
};

@Injectable()
export class ConsumptionEngineService implements OnModuleInit {
    private readonly logger = new Logger(ConsumptionEngineService.name);
    private sheetsCache: { data: any[]; ts: number } | null = null;
    private sheetsInflight: Promise<any[]> | null = null;
    private reportCache = new Map<string, { data: any; ts: number }>();
    private static readonly SHEETS_CACHE_TTL_MS = 60_000;
    private static readonly REPORT_CACHE_TTL_MS = 45_000;

    constructor(private readonly prisma: PrismaService) {}

    async onModuleInit() {
        await this.ensureRuleProductsTable();
    }

    private async ensureRuleProductsTable() {
        try {
            await this.prisma.$executeRawUnsafe(`
                CREATE TABLE IF NOT EXISTS "ConsumptionRuleProduct" (
                    "id" TEXT NOT NULL,
                    "ruleId" TEXT NOT NULL,
                    "componentProductId" TEXT NOT NULL,
                    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
                    "weightGrams" DOUBLE PRECISION,
                    CONSTRAINT "ConsumptionRuleProduct_pkey" PRIMARY KEY ("id"),
                    CONSTRAINT "ConsumptionRuleProduct_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ConsumptionRule"("id") ON DELETE CASCADE ON UPDATE CASCADE,
                    CONSTRAINT "ConsumptionRuleProduct_componentProductId_fkey" FOREIGN KEY ("componentProductId") REFERENCES "SellingProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE
                );
            `);
            await this.prisma.$executeRawUnsafe(
                `CREATE INDEX IF NOT EXISTS "ConsumptionRuleProduct_ruleId_idx" ON "ConsumptionRuleProduct"("ruleId");`,
            );
            await this.prisma.$executeRawUnsafe(
                `CREATE INDEX IF NOT EXISTS "ConsumptionRuleProduct_componentProductId_idx" ON "ConsumptionRuleProduct"("componentProductId");`,
            );
        } catch (err: any) {
            this.logger.warn(`ensureRuleProductsTable skipped: ${err?.message || err}`);
        }
    }

    private computeDirectRuleCost(rule: any): number {
        return (rule?.items || []).reduce(
            (s: number, ri: any) => s + (Number(ri.quantity) || 0) * effectiveUnitCost(ri.inventoryItem),
            0,
        );
    }

    private computeComponentProductCost(
        rp: { componentProductId: string; quantity?: number; weightGrams?: number | null },
        baseRuleByProduct: Map<string, any>,
    ): { unitCost: number; subtotal: number } {
        const compRule = baseRuleByProduct.get(rp.componentProductId);
        if (!compRule) return { unitCost: 0, subtotal: 0 };
        const rawCost = this.computeDirectRuleCost(compRule);
        const compBaseW = Number(compRule.weightGrams) || 0;
        const targetW = Number(rp.weightGrams) || 0;
        const scale = targetW > 0 && compBaseW > 0 ? targetW / compBaseW : 1;
        const unitCost = rawCost * scale;
        const qty = Math.max(0, Number(rp.quantity) || 0);
        return { unitCost, subtotal: unitCost * qty };
    }

    invalidateCache() {
        this.sheetsCache = null;
        this.reportCache.clear();
    }

    invalidateReportCache() {
        this.reportCache.clear();
    }

    /**
     * Lista todos los productos activos con su estado de ficha de consumo.
     */
    async listSheets() {
        const now = Date.now();
        if (this.sheetsCache && (now - this.sheetsCache.ts) < ConsumptionEngineService.SHEETS_CACHE_TTL_MS) {
            return this.sheetsCache.data;
        }

        if (!this.sheetsInflight) {
            this.sheetsInflight = (async () => {
                const [products, globalOptRules] = await Promise.all([
                    (this.prisma as any).sellingProduct.findMany({
                        where: { isActive: true },
                        orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
                        select: {
                            id: true,
                            name: true,
                            category: true,
                            price: true,
                            showOnWeb: true,
                            imageUrl: true,
                            productModifiers: {
                                orderBy: { sortOrder: 'asc' },
                                select: {
                                    modifierGroup: {
                                        select: {
                                            name: true,
                                            displayName: true,
                                            role: true,
                                            options: {
                                                where: { isActive: true },
                                                select: { id: true },
                                            },
                                        },
                                    },
                                },
                            },
                            consumptionRules: {
                                select: {
                                    modifierOptionId: true,
                                    kind: true,
                                    weightGrams: true,
                                    items: {
                                        select: {
                                            quantity: true,
                                            inventoryItem: { select: INVENTORY_COST_SELECT },
                                        },
                                    },
                                    products: {
                                        select: {
                                            componentProductId: true,
                                            quantity: true,
                                            weightGrams: true,
                                        },
                                    },
                                },
                            },
                        },
                    }),
                    (this.prisma as any).consumptionRule.findMany({
                        where: { sellingProductId: null, modifierOptionId: { not: null } },
                        select: { modifierOptionId: true },
                    }),
                ]);

                const globalOptIds = new Set((globalOptRules as any[]).map((r) => r.modifierOptionId));
                const baseRuleByProduct = new Map<string, any>();
                for (const p of products as any[]) {
                    const br = (p.consumptionRules || []).find((r: any) => !r.modifierOptionId);
                    if (br) baseRuleByProduct.set(p.id, br);
                }

                const mapped = products.map((p: any) => {
                    const rules: any[] = p.consumptionRules || [];
                    const baseRule = rules.find((r) => !r.modifierOptionId);
                    const optionRules = rules.filter((r) => !!r.modifierOptionId);
                    const allOptions = (p.productModifiers || []).flatMap(
                        (pm: any) => pm.modifierGroup?.options || [],
                    );
                    const configuredOptIds = new Set(optionRules.map((r) => r.modifierOptionId));
                    const configuredOptions = allOptions.filter(
                        (o: any) => configuredOptIds.has(o.id) || globalOptIds.has(o.id),
                    ).length;

                    const directBaseCost = this.computeDirectRuleCost(baseRule);
                    const productsBaseCost = (baseRule?.products || []).reduce(
                        (s: number, rp: any) => s + this.computeComponentProductCost(rp, baseRuleByProduct).subtotal,
                        0,
                    );
                    const baseCost = directBaseCost + productsBaseCost;
                    const baseItemsCount = baseRule?.items?.length || 0;
                    const baseProductsCount = baseRule?.products?.length || 0;

                    let status: 'READY' | 'PARTIAL' | 'EMPTY' = 'EMPTY';
                    if (baseRule || configuredOptions > 0) {
                        status = (allOptions.length === 0 || configuredOptions >= allOptions.length || !!baseRule)
                            ? (allOptions.length > 0 && configuredOptions === 0 ? 'PARTIAL' : 'READY')
                            : 'PARTIAL';
                    }

                    const hasProteinGroup = (p.productModifiers || []).some((pm: any) => {
                        const g = pm.modifierGroup;
                        return g && resolveModifierRole(g.name, g.displayName, g.role) === 'PROTEIN';
                    });

                    return {
                        id: p.id,
                        name: p.name,
                        category: p.category || 'SIN CATEGORÍA',
                        isPromoCategory: isPromoCategory(p.category),
                        price: Number(p.price) || 0,
                        showOnWeb: p.showOnWeb !== false,
                        imageUrl: p.imageUrl || null,
                        hasBaseRule: !!baseRule && (baseItemsCount > 0 || baseProductsCount > 0 || baseRule.kind === 'BASE_CEVICHE'),
                        baseItemsCount,
                        baseProductsCount,
                        baseWeightGrams: baseRule?.weightGrams || null,
                        baseCost: Math.round(baseCost),
                        usesCevicheRule: baseRule ? baseRule.kind === 'BASE_CEVICHE' : hasProteinGroup,
                        totalOptions: allOptions.length,
                        configuredOptions,
                        status,
                    };
                });

                this.sheetsCache = { data: mapped, ts: Date.now() };
                return mapped;
            })().finally(() => {
                this.sheetsInflight = null;
            });
        }

        return this.sheetsInflight;
    }

    /**
     * Obtiene la ficha completa de un producto: su regla base + todos sus modificadores y opciones.
     */
    async getSheet(productId: string) {
        const product = await (this.prisma as any).sellingProduct.findUnique({
            where: { id: productId },
            include: {
                productModifiers: {
                    orderBy: { sortOrder: 'asc' },
                    include: {
                        modifierGroup: {
                            include: {
                                options: {
                                    where: { isActive: true },
                                    orderBy: { sortOrder: 'asc' },
                                    include: {
                                        inventoryItem: true,
                                    },
                                },
                            },
                        },
                    },
                },
                consumptionRules: {
                    include: {
                        items: {
                            include: {
                                inventoryItem: {
                                    include: {
                                        productionRecipe: {
                                            include: { items: { include: { ingredient: true } } },
                                        },
                                    },
                                },
                            },
                        },
                        products: {
                            include: {
                                componentProduct: {
                                    select: { id: true, name: true, category: true, price: true, isActive: true },
                                },
                            },
                        },
                    },
                },
            },
        });

        if (!product) throw new NotFoundException('Producto no encontrado');

        const productOptionIds = (product.productModifiers || []).flatMap((pm: any) =>
            (pm.modifierGroup?.options || []).map((o: any) => o.id),
        );
        const rules: any[] = product.consumptionRules || [];
        const baseRule = rules.find((r) => !r.modifierOptionId) || null;
        const componentProductIds = [
            ...new Set<string>(
                rules.flatMap((r: any) => (r.products || []).map((rp: any) => rp.componentProductId).filter(Boolean)),
            ),
        ];

        const [globalOptionRules, componentBaseRules]: [any[], any[]] = await Promise.all([
            productOptionIds.length
                ? (this.prisma as any).consumptionRule.findMany({
                      where: { sellingProductId: null, modifierOptionId: { in: productOptionIds } },
                      include: {
                          items: {
                              include: {
                                  inventoryItem: {
                                      include: {
                                          productionRecipe: { include: { items: { include: { ingredient: true } } } },
                                      },
                                  },
                              },
                          },
                      },
                  })
                : Promise.resolve([]),
            componentProductIds.length
                ? (this.prisma as any).consumptionRule.findMany({
                      where: { sellingProductId: { in: componentProductIds }, modifierOptionId: null },
                      select: {
                          sellingProductId: true,
                          kind: true,
                          weightGrams: true,
                          proteinGrams: true,
                          items: {
                              select: {
                                  quantity: true,
                                  inventoryItem: { select: INVENTORY_COST_SELECT },
                              },
                          },
                      },
                  })
                : Promise.resolve([]),
        ]);

        const componentBaseByProduct = new Map<string, any>();
        for (const cr of componentBaseRules) {
            if (cr.sellingProductId) componentBaseByProduct.set(cr.sellingProductId, cr);
        }

        const ruleByOptionId = new Map<string, any>();
        for (const r of globalOptionRules) {
            if (r.modifierOptionId) ruleByOptionId.set(r.modifierOptionId, r);
        }
        for (const r of rules) {
            if (r.modifierOptionId) ruleByOptionId.set(r.modifierOptionId, r);
        }

        const formatRule = (r: any) => {
            if (!r) return null;
            const items = (r.items || []).map((ri: any) => {
                const unitCost = effectiveUnitCost(ri.inventoryItem);
                const subtotal = (Number(ri.quantity) || 0) * unitCost;
                return {
                    id: ri.id,
                    inventoryItemId: ri.inventoryItemId,
                    name: ri.inventoryItem?.name || 'Insumo',
                    unit: ri.inventoryItem?.unit || 'UN',
                    type: ri.inventoryItem?.type || 'RAW',
                    trackStock: ri.inventoryItem?.trackStock === true,
                    quantity: Number(ri.quantity) || 0,
                    role: ri.role || 'BASE',
                    omitIfNoVeggies: ri.omitIfNoVeggies === true,
                    unitCost: Math.round(unitCost),
                    subtotal: Math.round(subtotal),
                };
            });
            const products = (r.products || []).map((rp: any) => {
                const compRule = componentBaseByProduct.get(rp.componentProductId);
                const compBaseWeightGrams = compRule?.weightGrams ? Number(compRule.weightGrams) : null;
                const { unitCost, subtotal } = this.computeComponentProductCost(rp, componentBaseByProduct);
                const compItemsCount = compRule?.items?.length || 0;
                return {
                    id: rp.id,
                    componentProductId: rp.componentProductId,
                    name: rp.componentProduct?.name || 'Producto',
                    category: rp.componentProduct?.category || '',
                    quantity: Number(rp.quantity) || 1,
                    weightGrams: rp.weightGrams ? Number(rp.weightGrams) : null,
                    componentBaseWeightGrams: compBaseWeightGrams,
                    componentUsesCevicheRule: compRule?.kind === 'BASE_CEVICHE',
                    componentHasRecipe: !!compRule && (compItemsCount > 0 || compRule.kind === 'BASE_CEVICHE'),
                    componentItemsCount: compItemsCount,
                    unitCost: Math.round(unitCost),
                    subtotal: Math.round(subtotal),
                };
            });
            const cost = Math.round(
                items.reduce((s: number, i: any) => s + i.subtotal, 0)
                + products.reduce((s: number, p: any) => s + p.subtotal, 0),
            );
            return {
                id: r.id,
                kind: r.kind,
                channel: r.channel,
                isGlobal: !r.sellingProductId,
                weightGrams: r.weightGrams,
                proteinGrams: r.proteinGrams,
                multiplier: Number(r.multiplier) || 1,
                notes: r.notes || '',
                cost,
                items,
                products,
            };
        };

        const formattedBase = formatRule(baseRule);
        const productPrice = Number(product.price) || 0;

        const modifierGroups = (product.productModifiers || []).map((pm: any) => {
            const g = pm.modifierGroup;
            const role = resolveModifierRole(g.name, g.displayName, g.role);
            return {
                id: g.id,
                name: g.name,
                displayName: cleanModifierLabel(g.displayName || g.name),
                type: g.type,
                role,
                priceIsFinal: g.priceIsFinal === true,
                isRequired: pm.isRequired === true,
                options: (g.options || []).map((opt: any) => {
                    const rule = formatRule(ruleByOptionId.get(opt.id));
                    const optPrice = Number(opt.priceAdjustment) || 0;
                    const effectivePrice = g.priceIsFinal || role === 'SIZE' || optPrice >= productPrice
                        ? optPrice
                        : productPrice + optPrice;
                    const rawCost = rule?.cost || 0;
                    // Regla COTIZACION-002 §5.2: el costo se muestra solo si > 0 y <= precio de esa opción
                    const displayCost = rawCost > 0 && (effectivePrice <= 0 || rawCost <= effectivePrice) ? rawCost : null;
                    const inferredWeightGrams =
                        role === 'SIZE' || role === 'PORTION'
                            ? (rule?.weightGrams ? Number(rule.weightGrams) : parseWeightGramsFromLabel(opt.name))
                            : null;
                    return {
                        id: opt.id,
                        name: opt.name,
                        priceAdjustment: optPrice,
                        effectivePrice,
                        inferredWeightGrams,
                        inventoryItemId: opt.inventoryItemId || null,
                        inventoryItemName: opt.inventoryItem?.name || null,
                        rule,
                        displayCost,
                    };
                }),
            };
        });

        const hasProteinGroup = modifierGroups.some((g: any) => g.role === 'PROTEIN');

        return {
            product: {
                id: product.id,
                name: product.name,
                category: product.category,
                price: productPrice,
                imageUrl: product.imageUrl || null,
                isCevicheCategory: String(product.category || '').toUpperCase().includes('CEVICHE'),
                isPromoCategory: isPromoCategory(product.category),
            },
            usesCevicheRule: baseRule ? baseRule.kind === 'BASE_CEVICHE' : hasProteinGroup,
            baseRule: formattedBase,
            modifierGroups,
        };
    }

    /**
     * Trazabilidad inversa: muestra en qué productos, opciones y bases se consume un insumo.
     */
    async getItemUsage(inventoryItemId: string) {
        const item = await (this.prisma as any).inventoryItem.findUnique({
            where: { id: inventoryItemId },
            select: { id: true, name: true, unit: true, category: true, type: true, costPerUnit: true, currentStock: true },
        });
        if (!item) throw new NotFoundException('Insumo no encontrado');

        const [v2Items, legacyRecipeItems, directOptions] = await Promise.all([
            (this.prisma as any).consumptionRuleItem.findMany({
                where: { inventoryItemId },
                include: {
                    rule: {
                        include: {
                            sellingProduct: { select: { id: true, name: true, category: true, isActive: true } },
                            modifierOption: {
                                select: {
                                    id: true,
                                    name: true,
                                    modifierGroup: { select: { displayName: true, name: true } },
                                },
                            },
                        },
                    },
                },
            }),
            (this.prisma as any).recipeItem.findMany({
                where: { ingredientId: inventoryItemId },
                include: {
                    recipe: {
                        include: {
                            sellingProduct: { select: { id: true, name: true, category: true, isActive: true } },
                            outputItem: { select: { id: true, name: true, unit: true } },
                        },
                    },
                },
            }),
            (this.prisma as any).modifierOption.findMany({
                where: { inventoryItemId, isActive: true },
                include: {
                    modifierGroup: {
                        select: {
                            displayName: true,
                            name: true,
                            productModifiers: {
                                include: { sellingProduct: { select: { id: true, name: true, category: true } } },
                            },
                        },
                    },
                },
            }),
        ]);

        const v2Products = v2Items
            .filter((x: any) => x.rule?.sellingProduct)
            .map((x: any) => ({
                productId: x.rule.sellingProduct.id,
                productName: x.rule.sellingProduct.name,
                category: x.rule.sellingProduct.category,
                optionName: x.rule.modifierOption?.name || null,
                groupName: x.rule.modifierOption?.modifierGroup?.displayName || x.rule.modifierOption?.modifierGroup?.name || null,
                ruleKind: x.rule.kind,
                quantity: Number(x.quantity),
                unit: item.unit,
            }));

        const preparations = legacyRecipeItems
            .filter((x: any) => x.recipe?.outputItem)
            .map((x: any) => ({
                itemId: x.recipe.outputItem.id,
                name: x.recipe.outputItem.name,
                outputUnit: x.recipe.outputItem.unit,
                quantity: Number(x.quantity),
                unit: item.unit,
            }));

        const directModLinks = directOptions.map((o: any) => ({
            optionId: o.id,
            optionName: o.name,
            groupName: o.modifierGroup?.displayName || o.modifierGroup?.name,
            products: (o.modifierGroup?.productModifiers || []).map((pm: any) => pm.sellingProduct?.name).filter(Boolean),
        }));

        return {
            item,
            v2Products,
            preparations,
            directModLinks,
        };
    }

    /**
     * Guarda o actualiza la regla BASE de un producto.
     */
    async upsertBaseRule(
        productId: string,
        dto: {
            kind?: string;
            weightGrams?: number | null;
            proteinGrams?: number | null;
            notes?: string;
            items?: RuleItemInput[];
            products?: RuleProductInput[];
        },
    ) {
        const product = await (this.prisma as any).sellingProduct.findUnique({
            where: { id: productId },
            include: { productModifiers: { include: { modifierGroup: true } } },
        });
        if (!product) throw new NotFoundException('Producto no encontrado');

        const hasProteinGroup = (product.productModifiers || []).some((pm: any) => {
            const g = pm.modifierGroup;
            return g && resolveModifierRole(g.name, g.displayName, g.role) === 'PROTEIN';
        });
        const resolvedKind = dto.kind === 'BASE_CEVICHE' || dto.kind === 'BASE'
            ? dto.kind
            : (hasProteinGroup ? 'BASE_CEVICHE' : 'BASE');

        const [preparedItems, preparedProducts] = await Promise.all([
            this.normalizeRuleItems(dto.items || []),
            this.normalizeRuleProducts(productId, product.category, dto.products || []),
        ]);

        await (this.prisma as any).$transaction(async (tx: any) => {
            const existing = await tx.consumptionRule.findFirst({
                where: { sellingProductId: productId, modifierOptionId: null, channel: 'ALL' },
            });

            let ruleId = existing?.id;
            const data = {
                sellingProductId: productId,
                modifierOptionId: null,
                kind: resolvedKind,
                channel: 'ALL',
                weightGrams: dto.weightGrams ? Number(dto.weightGrams) : null,
                proteinGrams: dto.proteinGrams ? Number(dto.proteinGrams) : null,
                multiplier: 1,
                notes: dto.notes || null,
            };

            if (ruleId) {
                await tx.consumptionRule.update({ where: { id: ruleId }, data });
                await tx.consumptionRuleItem.deleteMany({ where: { ruleId } });
                if (dto.products !== undefined) {
                    await tx.consumptionRuleProduct.deleteMany({ where: { ruleId } });
                }
            } else {
                const created = await tx.consumptionRule.create({ data });
                ruleId = created.id;
            }

            if (preparedItems.length > 0) {
                await tx.consumptionRuleItem.createMany({
                    data: preparedItems.map((i) => ({ ...i, ruleId })),
                });
            }
            if (dto.products !== undefined && preparedProducts.length > 0) {
                await tx.consumptionRuleProduct.createMany({
                    data: preparedProducts.map((p) => ({ ...p, ruleId })),
                });
            }
        });

        this.invalidateCache();
        return this.getSheet(productId);
    }

    /**
     * Helper compartido para guardar reglas de opción (específica de producto o global por opción).
     */
    private async saveOptionRule(
        productId: string | null,
        optionId: string,
        dto: {
            kind?: string;
            channel?: string;
            weightGrams?: number | null;
            proteinGrams?: number | null;
            multiplier?: number;
            notes?: string;
            items?: RuleItemInput[];
            products?: RuleProductInput[];
        },
        productCategory?: string | null,
    ) {
        const channel = String(dto.channel || 'ALL').toUpperCase();
        const kind = String(dto.kind || 'OPTION_ITEMS').toUpperCase();
        if (kind === 'NONE') {
            await (this.prisma as any).consumptionRule.deleteMany({
                where: { sellingProductId: productId, modifierOptionId: optionId, channel },
            });
            this.invalidateCache();
            return null;
        }
        const multiplier = Math.max(0.1, Number(dto.multiplier) || 1);
        const [preparedItems, preparedProducts] = await Promise.all([
            this.normalizeRuleItems(dto.items || []),
            productId && dto.products !== undefined
                ? this.normalizeRuleProducts(productId, productCategory, dto.products || [])
                : Promise.resolve([]),
        ]);

        return (this.prisma as any).$transaction(async (tx: any) => {
            const existing = await tx.consumptionRule.findFirst({
                where: { sellingProductId: productId, modifierOptionId: optionId, channel },
            });

            const data = {
                sellingProductId: productId,
                modifierOptionId: optionId,
                kind,
                channel,
                weightGrams: dto.weightGrams ? Number(dto.weightGrams) : null,
                proteinGrams: dto.proteinGrams ? Number(dto.proteinGrams) : null,
                multiplier,
                notes: dto.notes || null,
            };

            let ruleId = existing?.id;
            if (ruleId) {
                await tx.consumptionRule.update({ where: { id: ruleId }, data });
                await tx.consumptionRuleItem.deleteMany({ where: { ruleId } });
                if (dto.products !== undefined) {
                    await tx.consumptionRuleProduct.deleteMany({ where: { ruleId } });
                }
            } else {
                const created = await tx.consumptionRule.create({ data });
                ruleId = created.id;
            }

            if (preparedItems.length > 0) {
                await tx.consumptionRuleItem.createMany({
                    data: preparedItems.map((i) => ({ ...i, ruleId })),
                });
            }
            if (dto.products !== undefined && preparedProducts.length > 0) {
                await tx.consumptionRuleProduct.createMany({
                    data: preparedProducts.map((p) => ({ ...p, ruleId })),
                });
            }

            return ruleId;
        }).then((ruleId: any) => {
            this.invalidateCache();
            return ruleId;
        });
    }

    /**
     * Guarda o actualiza la regla de una opción de modificador para un producto.
     */
    async upsertOptionRule(
        productId: string,
        optionId: string,
        dto: {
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
        const [product, option] = await Promise.all([
            (this.prisma as any).sellingProduct.findUnique({ where: { id: productId } }),
            (this.prisma as any).modifierOption.findUnique({ where: { id: optionId } }),
        ]);
        if (!product) throw new NotFoundException('Producto no encontrado');
        if (!option) throw new NotFoundException('Opción no encontrada');

        await this.saveOptionRule(productId, optionId, dto, product.category);
        return this.getSheet(productId);
    }

    /**
     * Guarda o elimina una regla global sobre la opción (aplica a todos los platos que usen esa opción).
     */
    async upsertGlobalOptionRule(
        optionId: string,
        dto: {
            kind?: string;
            channel?: string;
            weightGrams?: number | null;
            proteinGrams?: number | null;
            multiplier?: number;
            notes?: string;
            items?: RuleItemInput[];
        },
    ) {
        const option = await (this.prisma as any).modifierOption.findUnique({ where: { id: optionId } });
        if (!option) throw new NotFoundException('Opción no encontrada');
        await this.saveOptionRule(null, optionId, dto);
        return this.getOptionRuleSummary(optionId);
    }

    async getOptionRuleSummary(optionId: string) {
        const rule = await (this.prisma as any).consumptionRule.findFirst({
            where: { sellingProductId: null, modifierOptionId: optionId },
            include: {
                items: {
                    include: {
                        inventoryItem: {
                            include: { productionRecipe: { include: { items: { include: { ingredient: true } } } } },
                        },
                    },
                },
            },
        });
        if (!rule) return null;
        const items = (rule.items || []).map((ri: any) => {
            const unitCost = effectiveUnitCost(ri.inventoryItem);
            return {
                id: ri.id,
                inventoryItemId: ri.inventoryItemId,
                name: ri.inventoryItem?.name || 'Insumo',
                unit: ri.inventoryItem?.unit || 'UN',
                quantity: Number(ri.quantity) || 0,
                role: ri.role || 'BASE',
                unitCost: Math.round(unitCost),
                subtotal: Math.round((Number(ri.quantity) || 0) * unitCost),
            };
        });
        return {
            id: rule.id,
            kind: rule.kind,
            weightGrams: rule.weightGrams,
            multiplier: Number(rule.multiplier) || 1,
            cost: Math.round(items.reduce((s: number, i: any) => s + i.subtotal, 0)),
            items,
        };
    }

    async getOptionDetail(optionId: string) {
        const option = await (this.prisma as any).modifierOption.findUnique({
            where: { id: optionId },
            include: { inventoryItem: { select: { id: true, name: true, unit: true, role: true } } },
        });
        if (!option) throw new NotFoundException('Opción no encontrada');
        return {
            id: option.id,
            name: option.name,
            inventoryItemId: option.inventoryItemId || null,
            inventoryItemName: option.inventoryItem?.name || null,
            rule: await this.getOptionRuleSummary(optionId),
        };
    }

    async getGroupRules(groupId: string) {
        const group = await (this.prisma as any).modifierGroup.findUnique({
            where: { id: groupId },
            include: {
                options: {
                    orderBy: { sortOrder: 'asc' },
                    include: { inventoryItem: { select: { id: true, name: true, unit: true, role: true } } },
                },
            },
        });
        if (!group) throw new NotFoundException('Grupo no encontrado');
        const options = await Promise.all(
            (group.options || []).map(async (o: any) => ({
                id: o.id,
                name: o.name,
                isActive: o.isActive !== false,
                inventoryItemId: o.inventoryItemId || null,
                inventoryItemName: o.inventoryItem?.name || null,
                rule: await this.getOptionRuleSummary(o.id),
            })),
        );
        return { groupId: group.id, name: group.displayName || group.name, role: group.role, options };
    }

    async upsertGroupRules(
        groupId: string,
        entries: {
            optionId: string;
            kind?: string;
            weightGrams?: number | null;
            multiplier?: number;
            inventoryItemId?: string | null;
            items?: RuleItemInput[];
        }[],
    ) {
        for (const entry of entries || []) {
            if (!entry.optionId) continue;
            if (entry.inventoryItemId !== undefined) {
                await this.linkModifierOptionToInventory(entry.optionId, entry.inventoryItemId || null);
            }
            if (entry.kind !== undefined) {
                await this.saveOptionRule(null, entry.optionId, {
                    kind: entry.kind,
                    weightGrams: entry.weightGrams,
                    multiplier: entry.multiplier,
                    items: entry.items,
                });
            }
        }
        return this.getGroupRules(groupId);
    }

    async deleteRule(ruleId: string) {
        const rule = await (this.prisma as any).consumptionRule.findUnique({ where: { id: ruleId } });
        if (!rule) throw new NotFoundException('Regla no encontrada');
        await (this.prisma as any).consumptionRule.delete({ where: { id: ruleId } });
        this.invalidateCache();
        return { deleted: true, id: ruleId };
    }

    async linkModifierOptionToInventory(optionId: string, inventoryItemId: string | null) {
        if (inventoryItemId) {
            const inv = await (this.prisma as any).inventoryItem.findUnique({ where: { id: inventoryItemId } });
            if (!inv) throw new NotFoundException('Insumo no encontrado');
        }
        const updated = await (this.prisma as any).modifierOption.update({
            where: { id: optionId },
            data: { inventoryItemId: inventoryItemId || null },
            include: { inventoryItem: { select: { id: true, name: true, unit: true, role: true } } },
        });
        this.invalidateCache();
        return {
            id: updated.id,
            name: updated.name,
            inventoryItemId: updated.inventoryItemId,
            inventoryItemName: updated.inventoryItem?.name || null,
        };
    }

    private async normalizeRuleItems(inputs: RuleItemInput[]) {
        if (!Array.isArray(inputs) || inputs.length === 0) return [];
        const ids = [...new Set(inputs.map((i) => i.inventoryItemId).filter(Boolean))];
        const invItems = await (this.prisma as any).inventoryItem.findMany({
            where: { id: { in: ids } },
            select: { id: true, unit: true, role: true },
        });
        const byId = new Map<string, any>(invItems.map((i: any) => [i.id, i]));

        const result: { inventoryItemId: string; quantity: number; role: string; omitIfNoVeggies: boolean }[] = [];
        for (const item of inputs) {
            const inv = byId.get(item.inventoryItemId);
            if (!inv) throw new BadRequestException(`Insumo no encontrado: ${item.inventoryItemId}`);
            const qty = convertToInventoryUnit(item.quantity, item.unit, inv.unit);
            if (qty <= 0) continue;
            result.push({
                inventoryItemId: inv.id,
                quantity: qty,
                role: item.role || inv.role || 'BASE',
                omitIfNoVeggies: item.omitIfNoVeggies === true,
            });
        }
        return result;
    }

    private async normalizeRuleProducts(
        parentProductId: string,
        parentCategory: string | null | undefined,
        inputs: RuleProductInput[],
    ) {
        if (!Array.isArray(inputs) || inputs.length === 0) return [];
        if (!isPromoCategory(parentCategory)) {
            throw new BadRequestException('Solo los productos en Promos pueden incluir otros productos en su receta');
        }
        const ids = [...new Set(inputs.map((i) => i.componentProductId).filter(Boolean))];
        if (ids.includes(parentProductId)) {
            throw new BadRequestException('Un producto no puede incluirse a sí mismo');
        }
        const found = await (this.prisma as any).sellingProduct.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true, category: true },
        });
        const byId = new Map<string, any>(found.map((p: any) => [p.id, p]));

        const result: { componentProductId: string; quantity: number; weightGrams: number | null }[] = [];
        for (const item of inputs) {
            const comp = byId.get(item.componentProductId);
            if (!comp) throw new BadRequestException(`Producto incluido no encontrado: ${item.componentProductId}`);
            if (isPromoCategory(comp.category)) {
                throw new BadRequestException(`No puedes incluir otra promo ("${comp.name}") dentro de una promo`);
            }
            const qty = Number(item.quantity) || 0;
            if (qty <= 0) continue;
            const w = item.weightGrams != null && Number(item.weightGrams) > 0 ? Number(item.weightGrams) : null;
            result.push({
                componentProductId: comp.id,
                quantity: qty,
                weightGrams: w,
            });
        }
        return result;
    }

    private extractSelectedOptionCounts(modifiers: any): Map<string, number> {
        const selectedOptCounts = new Map<string, number>();
        const dynamicSelections = modifiers?.dynamicSelections || [];
        for (const sel of dynamicSelections) {
            for (const opt of sel.selectedOptions || []) {
                if (opt?.id) selectedOptCounts.set(opt.id, (selectedOptCounts.get(opt.id) || 0) + 1);
            }
            for (const optId of sel.selectedOptionIds || []) {
                if (optId) selectedOptCounts.set(optId, (selectedOptCounts.get(optId) || 0) + 1);
            }
        }
        return selectedOptCounts;
    }

    /**
     * Motor determinístico V2: calcula exactamente qué insumos descuenta una línea de pedido.
     * Nunca lanza error ni corta una venta si falta alguna regla o proteína.
     */
    async resolveLineConsumption(params: {
        sellingProductId: string;
        quantity: number;
        channel?: string;
        modifiers?: any;
    }): Promise<ConsumptionResolution> {
        const lineQty = Math.max(1, Number(params.quantity) || 1);
        const channel = String(params.channel || 'ALL').toUpperCase();

        if (!params.sellingProductId) {
            return { items: [], totalCost: 0, multiplierApplied: 1, warnings: ['Ítem sin producto asociado'], hasAnyRule: false };
        }

        const selectedOptCounts = this.extractSelectedOptionCounts(params.modifiers);
        const selectedOptionIds = [...selectedOptCounts.keys()];

        const [rules, selectedOptions] = await Promise.all([
            (this.prisma as any).consumptionRule.findMany({
                where: {
                    OR: [
                        { sellingProductId: params.sellingProductId },
                        ...(selectedOptionIds.length
                            ? [{ sellingProductId: null, modifierOptionId: { in: selectedOptionIds } }]
                            : []),
                    ],
                },
                select: {
                    sellingProductId: true,
                    modifierOptionId: true,
                    kind: true,
                    channel: true,
                    weightGrams: true,
                    proteinGrams: true,
                    multiplier: true,
                    items: {
                        select: {
                            quantity: true,
                            omitIfNoVeggies: true,
                            inventoryItem: { select: INVENTORY_COST_SELECT },
                        },
                    },
                    products: {
                        select: {
                            componentProductId: true,
                            quantity: true,
                            weightGrams: true,
                        },
                    },
                },
            }),
            selectedOptionIds.length
                ? (this.prisma as any).modifierOption.findMany({
                      where: { id: { in: selectedOptionIds } },
                      select: {
                          id: true,
                          name: true,
                          modifierGroup: { select: { name: true, displayName: true, role: true } },
                          inventoryItem: { select: INVENTORY_COST_SELECT },
                      },
                  })
                : Promise.resolve([]),
        ]);

        const componentIds = [
            ...new Set<string>(
                (rules as any[]).flatMap((r) => (r.products || []).map((rp: any) => rp.componentProductId).filter(Boolean)),
            ),
        ];
        const componentBaseRules = componentIds.length
            ? await (this.prisma as any).consumptionRule.findMany({
                  where: { sellingProductId: { in: componentIds }, modifierOptionId: null },
                  select: {
                      sellingProductId: true,
                      kind: true,
                      channel: true,
                      weightGrams: true,
                      proteinGrams: true,
                      items: {
                          select: {
                              quantity: true,
                              omitIfNoVeggies: true,
                              inventoryItem: { select: INVENTORY_COST_SELECT },
                          },
                      },
                  },
              })
            : [];
        const componentBaseByProduct = new Map<string, any>();
        for (const cr of componentBaseRules as any[]) {
            if (cr.sellingProductId && (cr.channel === channel || cr.channel === 'ALL')) {
                if (!componentBaseByProduct.has(cr.sellingProductId) || cr.channel === channel) {
                    componentBaseByProduct.set(cr.sellingProductId, cr);
                }
            }
        }

        return this.computeLineConsumption({
            sellingProductId: params.sellingProductId,
            quantity: lineQty,
            channel,
            selectedOptCounts,
            rules,
            selectedOptions,
            componentBaseByProduct,
        });
    }

    private computeLineConsumption(params: {
        sellingProductId: string;
        quantity: number;
        channel: string;
        selectedOptCounts: Map<string, number>;
        rules: any[];
        selectedOptions: any[];
        componentBaseByProduct?: Map<string, any>;
    }): ConsumptionResolution {
        const { sellingProductId, channel, selectedOptCounts, rules, selectedOptions, componentBaseByProduct } = params;
        const lineQty = Math.max(1, Number(params.quantity) || 1);
        const warnings: string[] = [];

        if (!rules.length) {
            return { items: [], totalCost: 0, multiplierApplied: 1, warnings: ['Producto sin ficha de consumo V2 aún'], hasAnyRule: false };
        }

        const baseRule = rules.find((r: any) => !r.modifierOptionId && (r.channel === channel || r.channel === 'ALL'));
        const hasSelectedProtein = selectedOptions.some((o: any) => {
            const gRole = resolveModifierRole(o.modifierGroup?.name, o.modifierGroup?.displayName, o.modifierGroup?.role);
            return gRole === 'PROTEIN';
        });
        const usesCevicheProteinRule = baseRule ? baseRule.kind === 'BASE_CEVICHE' : hasSelectedProtein;
        const pickOptionRule = (optId: string) =>
            rules.find((r: any) => r.sellingProductId === sellingProductId && r.modifierOptionId === optId && r.channel === channel)
            || rules.find((r: any) => r.sellingProductId === sellingProductId && r.modifierOptionId === optId && r.channel === 'ALL')
            || rules.find((r: any) => !r.sellingProductId && r.modifierOptionId === optId && r.channel === channel)
            || rules.find((r: any) => !r.sellingProductId && r.modifierOptionId === optId && r.channel === 'ALL');

        let multiplier = 1;
        let noVeggies = false;
        let targetWeightGrams: number | null = null;
        let targetProteinGrams: number | null = null;

        for (const opt of selectedOptions) {
            const rule = pickOptionRule(opt.id);
            const gRole = resolveModifierRole(opt.modifierGroup?.name, opt.modifierGroup?.displayName, opt.modifierGroup?.role);
            if (rule?.kind === 'MULTIPLIER') {
                multiplier *= Math.max(0.1, Number(rule.multiplier) || 1);
            }
            if (rule?.kind === 'NO_VEGGIE' || gRole === 'REMOVE') {
                noVeggies = true;
            }
            if (rule?.kind === 'SIZE_WEIGHT' && rule.weightGrams) {
                targetWeightGrams = Math.max(targetWeightGrams || 0, Number(rule.weightGrams));
                if (rule.proteinGrams) targetProteinGrams = Number(rule.proteinGrams);
            } else if (rule?.proteinGrams && Number(rule.proteinGrams) > 0) {
                targetProteinGrams = Math.max(targetProteinGrams || 0, Number(rule.proteinGrams));
            } else if (gRole === 'SIZE' || gRole === 'PORTION') {
                const inferred = parseWeightGramsFromLabel(opt.name);
                if (inferred) {
                    targetWeightGrams = Math.max(targetWeightGrams || 0, inferred);
                }
            }
        }

        const accumulated = new Map<string, ResolvedConsumptionItem>();
        const addAcc = (invItem: any, qty: number, source: ResolvedConsumptionItem['source']) => {
            if (!invItem || qty <= 0) return;
            const unitCost = effectiveUnitCost(invItem);
            const prev = accumulated.get(invItem.id);
            if (prev) {
                prev.quantity += qty;
                prev.subtotal = prev.quantity * prev.costPerUnit;
            } else {
                accumulated.set(invItem.id, {
                    inventoryItemId: invItem.id,
                    name: invItem.name,
                    quantity: qty,
                    unit: invItem.unit,
                    role: invItem.role || 'BASE',
                    costPerUnit: unitCost,
                    subtotal: qty * unitCost,
                    trackStock: invItem.trackStock === true,
                    source,
                });
            }
        };

        // 1. Aplicar regla BASE (escalada si hay SIZE_WEIGHT y baseRule.weightGrams)
        const includedCevicheComponents: { compRule: any; weightGrams: number; compQty: number }[] = [];
        if (baseRule) {
            const baseWeight = Number(baseRule.weightGrams) || 0;
            const scale = (targetWeightGrams && baseWeight > 0) ? (targetWeightGrams / baseWeight) : 1;

            for (const ri of baseRule.items || []) {
                if (noVeggies && ri.omitIfNoVeggies) continue;
                addAcc(ri.inventoryItem, Number(ri.quantity) * scale * multiplier * lineQty, 'BASE');
            }

            // 1b. Expandir productos incluidos en promos (heredan la receta individual de cada producto)
            for (const rp of baseRule.products || []) {
                const compRule = componentBaseByProduct?.get(rp.componentProductId);
                const compQty = Math.max(0.01, Number(rp.quantity) || 1);
                if (!compRule) {
                    warnings.push('Un producto incluido en esta promo aún no tiene ficha de consumo');
                    continue;
                }
                const compBaseW = Number(compRule.weightGrams) || 0;
                const targetCompW = Number(rp.weightGrams) || 0;
                const compScale = targetCompW > 0 && compBaseW > 0 ? targetCompW / compBaseW : 1;

                for (const ri of compRule.items || []) {
                    if (noVeggies && ri.omitIfNoVeggies) continue;
                    addAcc(ri.inventoryItem, Number(ri.quantity) * compScale * compQty * multiplier * lineQty, 'BASE');
                }

                if (compRule.kind === 'BASE_CEVICHE') {
                    includedCevicheComponents.push({
                        compRule,
                        weightGrams: targetCompW || compBaseW || 1000,
                        compQty,
                    });
                }
            }
        }

        // 2. Proteínas seleccionadas cuando hay grupo PROTEIN + formato con peso (o regla ceviche con peso base fijo)
        const proteinOptions = selectedOptions.filter((o: any) => {
            const gRole = resolveModifierRole(o.modifierGroup?.name, o.modifierGroup?.displayName, o.modifierGroup?.role);
            return gRole === 'PROTEIN';
        });

        const effectiveProteinWeight = targetWeightGrams || (Number(baseRule?.weightGrams) || null);
        const effectiveProteinGrams = targetProteinGrams ?? (baseRule?.proteinGrams ? Number(baseRule.proteinGrams) : null);
        const distributedByOwnRule = usesCevicheProteinRule && proteinOptions.length > 0 && Boolean(effectiveProteinWeight || effectiveProteinGrams);
        if (distributedByOwnRule) {
            const totalProteinG = effectiveProteinGrams ?? this.lookupProteinGrams(effectiveProteinWeight || 1000);
            const withInv = proteinOptions.filter((p: any) => !!p.inventoryItem);
            const withoutInv = proteinOptions.filter((p: any) => !p.inventoryItem);
            for (const missing of withoutInv) {
                warnings.push(`Proteína "${missing.name}" sin insumo vinculado en inventario`);
            }

            if (withInv.length > 0) {
                const weights = this.distributeProteins(withInv, effectiveProteinWeight || 1000, totalProteinG);
                for (const [inv, grams] of weights) {
                    try {
                        const qtyInUnit = convertToInventoryUnit(grams, 'G', inv.unit);
                        addAcc(inv, qtyInUnit * multiplier * lineQty, 'SIZE_PROTEIN');
                    } catch {
                        warnings.push(`Proteína "${inv.name}" en unidad ${inv.unit} incompatible con gramos`);
                    }
                }
            }
        } else if (includedCevicheComponents.length > 0 && proteinOptions.length > 0) {
            // Promo con Ceviche incluido (ej: Promo Express = Ceviche 250g + Empanada): distribuye las proteínas elegidas según el peso del ceviche incluido
            const withInv = proteinOptions.filter((p: any) => !!p.inventoryItem);
            const withoutInv = proteinOptions.filter((p: any) => !p.inventoryItem);
            for (const missing of withoutInv) {
                warnings.push(`Proteína "${missing.name}" sin insumo vinculado en inventario`);
            }
            if (withInv.length > 0) {
                for (const comp of includedCevicheComponents) {
                    const compBaseW = Number(comp.compRule.weightGrams) || 0;
                    const compScale = comp.weightGrams > 0 && compBaseW > 0 ? comp.weightGrams / compBaseW : 1;
                    const totalProteinG = comp.compRule.proteinGrams
                        ? Number(comp.compRule.proteinGrams) * compScale
                        : this.lookupProteinGrams(comp.weightGrams);
                    const weights = this.distributeProteins(withInv, comp.weightGrams, totalProteinG);
                    for (const [inv, grams] of weights) {
                        try {
                            const qtyInUnit = convertToInventoryUnit(grams, 'G', inv.unit);
                            addAcc(inv, qtyInUnit * comp.compQty * multiplier * lineQty, 'SIZE_PROTEIN');
                        } catch {
                            warnings.push(`Proteína "${inv.name}" en unidad ${inv.unit} incompatible con gramos`);
                        }
                    }
                }
            }
        }

        // 3. Reglas explícitas por opción (packs, extras repetibles, salsas, bebidas, formatos fijos, acompañamientos de promo)
        for (const opt of selectedOptions) {
            const rule = pickOptionRule(opt.id);
            if (!rule) continue;
            const optRepeat = selectedOptCounts.get(opt.id) || 1;
            for (const ri of rule.items || []) {
                if (noVeggies && ri.omitIfNoVeggies) continue;
                addAcc(ri.inventoryItem, Number(ri.quantity) * optRepeat * multiplier * lineQty, 'OPTION');
            }
            for (const rp of rule.products || []) {
                const compRule = componentBaseByProduct?.get(rp.componentProductId);
                if (!compRule) {
                    warnings.push(`Producto incluido en opción "${opt.name}" sin ficha de consumo`);
                    continue;
                }
                const compBaseW = Number(compRule.weightGrams) || 0;
                const targetCompW = Number(rp.weightGrams) || 0;
                const compScale = targetCompW > 0 && compBaseW > 0 ? targetCompW / compBaseW : 1;
                const compQty = Math.max(0.01, Number(rp.quantity) || 1);
                for (const ci of compRule.items || []) {
                    if (noVeggies && ci.omitIfNoVeggies) continue;
                    addAcc(ci.inventoryItem, Number(ci.quantity) * compScale * compQty * optRepeat * multiplier * lineQty, 'OPTION');
                }
            }
        }

        const items = [...accumulated.values()].map((i) => ({
            ...i,
            quantity: Math.round(i.quantity * 10000) / 10000,
            subtotal: Math.round(i.subtotal * 100) / 100,
        }));
        const totalCost = Math.round(items.reduce((s, i) => s + i.subtotal, 0) * 100) / 100;

        return {
            items,
            totalCost,
            multiplierApplied: multiplier,
            warnings,
            hasAnyRule: true,
        };
    }

    private lookupProteinGrams(weightGrams: number): number {
        const key = weightGrams >= 900 ? '1000' : weightGrams >= 700 ? '750' : weightGrams >= 450 ? '500' : weightGrams >= 300 ? '350' : '250';
        return CEVICHE_RULES[key]?.proteinTotal ?? Math.round(weightGrams * 0.36);
    }

    private distributeProteins(proteinOpts: any[], weightGrams: number, totalProteinG: number): [any, number][] {
        const key = weightGrams >= 900 ? '1000' : weightGrams >= 700 ? '750' : weightGrams >= 450 ? '500' : weightGrams >= 300 ? '350' : '250';
        const rule = CEVICHE_RULES[key];
        const count = proteinOpts.length;

        if (!rule || count > 3) {
            const each = totalProteinG / Math.max(1, count);
            return proteinOpts.map((p) => [p.inventoryItem, each]);
        }

        const premiums = proteinOpts.filter((p) => p.inventoryItem?.role === 'PROTEIN_SPECIAL');
        const standards = proteinOpts.filter((p) => p.inventoryItem?.role !== 'PROTEIN_SPECIAL');

        if (count === 1) return [[proteinOpts[0].inventoryItem, totalProteinG]];
        if (count === 2) {
            if (premiums.length === 1 && standards.length === 1 && totalProteinG === rule.proteinTotal) {
                return [
                    [standards[0].inventoryItem, rule.distribution[2].withPremium.std],
                    [premiums[0].inventoryItem, rule.distribution[2].withPremium.premium],
                ];
            }
            return proteinOpts.map((p) => [p.inventoryItem, totalProteinG / 2]);
        }
        if (premiums.length > 0 && standards.length > 0 && totalProteinG === rule.proteinTotal) {
            return proteinOpts.map((p) => [
                p.inventoryItem,
                p.inventoryItem?.role === 'PROTEIN_SPECIAL'
                    ? rule.distribution[3].withPremium.premium
                    : rule.distribution[3].withPremium.std,
            ]);
        }
        return proteinOpts.map((p) => [p.inventoryItem, totalProteinG / 3]);
    }

    /**
     * Reporte de consumo teórico calculado desde las ventas aprobadas por rango de fechas o últimos N días.
     */
    async getConsumptionReport(params: { days?: number; from?: string; to?: string } = {}) {
        const isValidDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
        let since: Date;
        let until: Date;
        let fromStr: string;
        let toStr: string;

        if (isValidDate(params.from) || isValidDate(params.to)) {
            const todayCl = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
            fromStr = isValidDate(params.from) ? params.from! : todayCl;
            toStr = isValidDate(params.to) ? params.to! : fromStr;
            if (fromStr > toStr) [fromStr, toStr] = [toStr, fromStr];
            since = new Date(`${fromStr}T00:00:00.000-03:00`);
            until = new Date(`${toStr}T23:59:59.999-03:00`);
        } else if (params.days && Number.isFinite(params.days)) {
            const windowDays = Math.max(1, Math.min(365, params.days));
            until = new Date();
            since = new Date(until.getTime() - windowDays * 24 * 3600_000);
            fromStr = since.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
            toStr = until.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
        } else {
            // Semana actual en curso (lunes -> hoy en America/Santiago)
            const todayCl = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
            const [y, m, d] = todayCl.split('-').map(Number);
            const utcMidnight = new Date(Date.UTC(y, m - 1, d));
            const dayOfWeek = utcMidnight.getUTCDay();
            const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
            utcMidnight.setUTCDate(utcMidnight.getUTCDate() - diffToMon);
            fromStr = utcMidnight.toISOString().slice(0, 10);
            toStr = todayCl;
            since = new Date(`${fromStr}T00:00:00.000-03:00`);
            until = new Date(`${toStr}T23:59:59.999-03:00`);
        }

        const cacheKey = `${fromStr}:${toStr}`;
        const cachedReport = this.reportCache.get(cacheKey);
        if (cachedReport && (Date.now() - cachedReport.ts) < ConsumptionEngineService.REPORT_CACHE_TTL_MS) {
            return cachedReport.data;
        }

        const sales = await (this.prisma as any).sale.findMany({
            where: {
                status: { not: 'CANCELLED' },
                paymentStatus: 'APPROVED',
                createdAt: { gte: since, lte: until },
            },
            select: {
                channel: true,
                items: {
                    select: {
                        sellingProductId: true,
                        quantity: true,
                        modifiers: true,
                        sellingProduct: { select: { name: true } },
                    },
                },
            },
        });

        const productIdSet = new Set<string>();
        const optionIdSet = new Set<string>();
        const parsedLines: {
            productId: string;
            productName: string;
            quantity: number;
            channel: string;
            selectedOptCounts: Map<string, number>;
        }[] = [];

        let linesAnalyzed = 0;
        for (const sale of sales) {
            const saleChannel = String(sale.channel || 'ALL').toUpperCase();
            for (const item of sale.items || []) {
                linesAnalyzed++;
                if (!item.sellingProductId) continue;
                const selectedOptCounts = this.extractSelectedOptionCounts(item.modifiers);
                productIdSet.add(item.sellingProductId);
                for (const optId of selectedOptCounts.keys()) optionIdSet.add(optId);
                parsedLines.push({
                    productId: item.sellingProductId,
                    productName: item.sellingProduct?.name || 'Producto',
                    quantity: item.quantity,
                    channel: saleChannel,
                    selectedOptCounts,
                });
            }
        }

        const productIds = [...productIdSet];
        const optionIds = [...optionIdSet];
        const [allRules, allOptions] = productIds.length
            ? await Promise.all([
                  (this.prisma as any).consumptionRule.findMany({
                      where: {
                          OR: [
                              { sellingProductId: { in: productIds } },
                              ...(optionIds.length
                                  ? [{ sellingProductId: null, modifierOptionId: { in: optionIds } }]
                                  : []),
                          ],
                      },
                      select: {
                          sellingProductId: true,
                          modifierOptionId: true,
                          kind: true,
                          channel: true,
                          weightGrams: true,
                          proteinGrams: true,
                          multiplier: true,
                          items: {
                              select: {
                                  quantity: true,
                                  omitIfNoVeggies: true,
                                  inventoryItem: { select: INVENTORY_COST_SELECT },
                              },
                          },
                          products: {
                              select: {
                                  componentProductId: true,
                                  quantity: true,
                                  weightGrams: true,
                              },
                          },
                      },
                  }),
                  optionIds.length
                      ? (this.prisma as any).modifierOption.findMany({
                            where: { id: { in: optionIds } },
                            select: {
                                id: true,
                                name: true,
                                modifierGroup: { select: { name: true, displayName: true, role: true } },
                                inventoryItem: { select: INVENTORY_COST_SELECT },
                            },
                        })
                      : Promise.resolve([]),
              ])
            : [[], []];

        const rulesByProduct = new Map<string, any[]>();
        const globalRuleByOpt = new Map<string, any[]>();
        const reportCompIds = new Set<string>();
        for (const rule of allRules as any[]) {
            if (rule.sellingProductId) {
                const arr = rulesByProduct.get(rule.sellingProductId);
                if (arr) arr.push(rule);
                else rulesByProduct.set(rule.sellingProductId, [rule]);
            } else if (rule.modifierOptionId) {
                const arr = globalRuleByOpt.get(rule.modifierOptionId);
                if (arr) arr.push(rule);
                else globalRuleByOpt.set(rule.modifierOptionId, [rule]);
            }
            for (const rp of rule.products || []) {
                if (rp.componentProductId) reportCompIds.add(rp.componentProductId);
            }
        }
        const missingCompIds = [...reportCompIds].filter((id) => !rulesByProduct.has(id));
        const extraCompRules = missingCompIds.length
            ? await (this.prisma as any).consumptionRule.findMany({
                  where: { sellingProductId: { in: missingCompIds }, modifierOptionId: null },
                  select: {
                      sellingProductId: true,
                      kind: true,
                      channel: true,
                      weightGrams: true,
                      proteinGrams: true,
                      items: {
                          select: {
                              quantity: true,
                              omitIfNoVeggies: true,
                              inventoryItem: { select: INVENTORY_COST_SELECT },
                          },
                      },
                  },
              })
            : [];
        const reportCompBaseByProduct = new Map<string, any>();
        for (const rule of [...(allRules as any[]), ...(extraCompRules as any[])]) {
            if (rule.sellingProductId && !rule.modifierOptionId && !reportCompBaseByProduct.has(rule.sellingProductId)) {
                reportCompBaseByProduct.set(rule.sellingProductId, rule);
            }
        }
        const optionById = new Map<string, any>((allOptions as any[]).map((o) => [o.id, o]));

        const aggregated = new Map<
            string,
            {
                inventoryItemId: string;
                name: string;
                unit: string;
                totalConsumed: number;
                estimatedCost: number;
                byProduct: Map<string, number>;
            }
        >();

        let linesWithRule = 0;

        for (const line of parsedLines) {
            const productRules = rulesByProduct.get(line.productId) || [];
            const lineRules = [...productRules];
            const selectedOptions: any[] = [];
            for (const optId of line.selectedOptCounts.keys()) {
                const gRules = globalRuleByOpt.get(optId);
                if (gRules) lineRules.push(...gRules);
                const opt = optionById.get(optId);
                if (opt) selectedOptions.push(opt);
            }

            const resolved = this.computeLineConsumption({
                sellingProductId: line.productId,
                quantity: line.quantity,
                channel: line.channel,
                selectedOptCounts: line.selectedOptCounts,
                rules: lineRules,
                selectedOptions,
                componentBaseByProduct: reportCompBaseByProduct,
            });
            if (!resolved.hasAnyRule) continue;
            linesWithRule++;

            for (const c of resolved.items) {
                const prev = aggregated.get(c.inventoryItemId);
                if (prev) {
                    prev.totalConsumed += c.quantity;
                    prev.estimatedCost += c.subtotal;
                    prev.byProduct.set(line.productName, (prev.byProduct.get(line.productName) || 0) + c.quantity);
                } else {
                    const byProduct = new Map<string, number>();
                    byProduct.set(line.productName, c.quantity);
                    aggregated.set(c.inventoryItemId, {
                        inventoryItemId: c.inventoryItemId,
                        name: c.name,
                        unit: c.unit,
                        totalConsumed: c.quantity,
                        estimatedCost: c.subtotal,
                        byProduct,
                    });
                }
            }
        }

        const invIds = [...aggregated.keys()];
        const invRows = invIds.length
            ? await (this.prisma as any).inventoryItem.findMany({
                  where: { id: { in: invIds } },
                  select: { id: true, currentStock: true, category: true },
              })
            : [];
        const invById = new Map<string, any>(invRows.map((r: any) => [r.id, r]));

        const items = [...aggregated.values()]
            .map((r) => {
                const inv = invById.get(r.inventoryItemId);
                return {
                    inventoryItemId: r.inventoryItemId,
                    name: r.name,
                    category: inv?.category || 'GENERAL',
                    unit: r.unit,
                    currentStock: Number(inv?.currentStock) || 0,
                    totalConsumed: Math.round(r.totalConsumed * 1000) / 1000,
                    estimatedCost: Math.round(r.estimatedCost),
                    byProduct: [...r.byProduct.entries()]
                        .map(([productName, qty]) => ({ productName, qty: Math.round(qty * 1000) / 1000 }))
                        .sort((a, b) => b.qty - a.qty),
                };
            })
            .sort((a, b) => b.estimatedCost - a.estimatedCost || b.totalConsumed - a.totalConsumed);

        const result = {
            from: fromStr,
            to: toStr,
            salesCount: sales.length,
            linesAnalyzed,
            linesWithRule,
            totalEstimatedCost: items.reduce((s, i) => s + i.estimatedCost, 0),
            items,
        };

        if (this.reportCache.size >= 20) {
            const firstKey = this.reportCache.keys().next().value;
            if (firstKey !== undefined) this.reportCache.delete(firstKey);
        }
        this.reportCache.set(cacheKey, { data: result, ts: Date.now() });
        return result;
    }
}
