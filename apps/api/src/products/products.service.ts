import { Injectable, OnModuleInit, Logger, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AvailabilityService } from '../availability/availability.service';
import { cleanModifierLabel } from '../common/clean-label';
import { isInventoryEnforced } from '../config/flags';

import { MOCK_PRODUCTS } from './products.seed';
import { seedMasterRecipes } from '../recipe-engineering/master-recipes.seed';

@Injectable()
export class ProductsService implements OnModuleInit {
    private readonly logger = new Logger(ProductsService.name);
    private activeCache: { data: any[]; ts: number; version: string } | null = null;
    private activeInflight: Promise<any[]> | null = null;
    private readonly ACTIVE_TTL_MS = 10 * 60_000;

    private invalidateActiveCache() {
        this.activeCache = null;
    }

    invalidateActiveCatalog() {
        this.invalidateActiveCache();
    }

    constructor(
        private prisma: PrismaService,
        private availabilityService: AvailabilityService,
    ) { }

    async onModuleInit() {
        // En producción, NO ejecutar seed automático
        // Setear SKIP_SEED=false solo para primera carga de datos
        const skipSeed = process.env.SKIP_SEED !== 'false';
        if (skipSeed) {
            this.logger.log('Catalog auto-seed SKIPPED (SKIP_SEED != false). Set SKIP_SEED=false to force sync.');
            return;
        }
        this.ensureDatabaseInitialized();
    }

    private async ensureDatabaseInitialized() {
        try {
            this.logger.log('Syncing Catalog with Seed Data...');

            for (const p of MOCK_PRODUCTS) {
                const existing = await this.prisma.sellingProduct.findFirst({
                    where: { name: p.name },
                    include: { variants: true }
                });

                const seedImageUrl = (p as any).imageUrl
                    ? ((p as any).imageUrl.startsWith('http') || (p as any).imageUrl.startsWith('/') ? (p as any).imageUrl : `/assets/${(p as any).imageUrl}`)
                    : `/assets/${p.name}.png`;

                if (existing) {
                    await this.prisma.sellingProduct.update({
                        where: { id: existing.id },
                        data: {
                            description: p.description,
                            price: p.price,
                            category: p.category,
                            isConfigurable: p.isConfigurable,
                            maxProteins: (p as any).maxProteins ?? 0,
                            isActive: p.isActive,
                            imageUrl: seedImageUrl
                        }
                    });

                    // Sync variants for existing product
                    const mockVariants = (p as any).variants || [];
                    if (mockVariants.length > 0) {
                        for (const mv of mockVariants) {
                            const existingVariant = (existing as any).variants?.find((v: any) => v.name === mv.name);
                            if (existingVariant) {
                                await this.prisma.productVariant.update({
                                    where: { id: existingVariant.id },
                                    data: { price: mv.price, isActive: true }
                                });
                            } else {
                                await this.prisma.productVariant.create({
                                    data: {
                                        sellingProductId: existing.id,
                                        name: mv.name,
                                        price: mv.price,
                                        isActive: true
                                    }
                                });
                            }
                        }
                    }
                } else {
                    // Create new product
                    await this.prisma.sellingProduct.create({
                        data: {
                            name: p.name,
                            description: p.description,
                            price: p.price,
                            category: p.category,
                            imageUrl: seedImageUrl,
                            imageKey: (p as any).imageUrl || `${p.name}.png`,
                            isActive: p.isActive,
                            isConfigurable: p.isConfigurable,
                            maxProteins: (p as any).maxProteins || 0,
                            variants: (p as any).variants ? {
                                create: (p as any).variants.map((v: any) => ({
                                    name: v.name,
                                    price: v.price,
                                    isActive: true
                                }))
                            } : undefined
                        }
                    });
                }
            }

            // 3. Seed Master Recipes (solo si no existen)
            try {
                const existingRecipes = await this.prisma.recipe.count();
                if (existingRecipes === 0) {
                    this.logger.log('No recipes found, seeding master recipes...');
                    await seedMasterRecipes(this.prisma);
                } else {
                    this.logger.log(`${existingRecipes} recipes exist, skipping seed.`);
                }
            } catch (e) {
                this.logger.warn('Master Recipes seeding skipped: ' + e.message);
            }

            this.logger.log('Catalog Sync Complete.');
        } catch (error) {
            this.logger.error('Failed to seed database', error);
        }
    }

    private enrichProduct = (p: any) => {
        const enriched = {
            ...p,
            price: Number(p.price),
            sortOrder: p.sortOrder || 0,
        };

        if (enriched.variants) {
            enriched.variants = enriched.variants.map((v: any) => ({
                ...v,
                price: Number(v.price)
            }));
        }

        // Transform productModifiers into a clean frontend-friendly structure
        if (enriched.productModifiers && enriched.productModifiers.length > 0) {
            enriched.modifiers = enriched.productModifiers.map((pm: any) => ({
                groupId: pm.modifierGroupId,
                groupName: cleanModifierLabel(pm.modifierGroup.displayName || pm.modifierGroup.name),
                displayName: cleanModifierLabel(pm.modifierGroup.displayName || pm.modifierGroup.name),
                type: (pm.overrideMax ?? pm.modifierGroup.maxSelections) > 1 ? 'MULTI_SELECT' : pm.modifierGroup.type,
                role: pm.modifierGroup.role || 'OTHER',
                priceIsFinal: pm.modifierGroup.priceIsFinal === true,
                showOnWeb: pm.modifierGroup.showOnWeb !== false,
                showOnPos: pm.modifierGroup.showOnPos !== false,
                showOnSalon: pm.modifierGroup.showOnSalon !== false,
                isRequired: pm.isRequired,
                sortOrder: pm.sortOrder,
                minSelections: pm.overrideMin ?? pm.modifierGroup.minSelections,
                maxSelections: pm.overrideMax ?? pm.modifierGroup.maxSelections,
                options: pm.modifierGroup.options.map((o: any) => ({
                    id: o.id,
                    name: o.name,
                    priceAdjustment: Number(o.priceAdjustment),
                    isDefault: o.isDefault,
                })),
            }));
            delete enriched.productModifiers;
        } else {
            enriched.modifiers = [];
            delete enriched.productModifiers;
        }

        if (!enriched.imageUrl) {
            let filename = enriched.name;
            let ext = '.png'; // Default to png for catalog images in this version

            if (enriched.name === 'Ceviche Peruano 500g') ext = '.jpeg';
            if (enriched.category === 'EMPANADAS') ext = '.jpg';

            enriched.imageUrl = `/assets/${filename}${ext}`;
        }
        return enriched;
    };

    private sortProducts(products: any[]) {
        return products.sort((a, b) => {
            const sa = a.sortOrder ?? 9999;
            const sb = b.sortOrder ?? 9999;
            if (sa !== sb) return sa - sb;
            return a.name.localeCompare(b.name);
        });
    }

    async findActive(channel?: string) {
        const data = await this.loadActiveCached();
        if (String(channel || '').trim().toLowerCase() === 'web') {
            return data.filter((product) => product.showOnWeb !== false);
        }
        return data;
    }

    private async loadActiveCached() {
        if (
            this.activeCache
            && this.activeCache.version === this.prisma.catalogVersion
            && (Date.now() - this.activeCache.ts) < this.ACTIVE_TTL_MS
        ) {
            return this.activeCache.data;
        }
        if (this.activeInflight) {
            return this.activeInflight;
        }
        this.activeInflight = this.loadActiveCatalog().finally(() => { this.activeInflight = null; });
        return this.activeInflight;
    }

    private async loadActiveCatalog() {
        const version = this.prisma.catalogVersion;
        const t0 = Date.now();
        const products = await this.prisma.sellingProduct.findMany({
            where: { isActive: true },
            select: {
                id: true,
                name: true,
                description: true,
                category: true,
                imageUrl: true,
                price: true,
                isActive: true,
                showOnWeb: true,
                isConfigurable: true,
                maxProteins: true,
                sortOrder: true,
                hoverVideoUrl: true,
                variants: { select: { id: true, name: true, price: true, isActive: true } },
                productModifiers: {
                    orderBy: { sortOrder: 'asc' },
                    select: {
                        modifierGroupId: true,
                        isRequired: true,
                        sortOrder: true,
                        overrideMin: true,
                        overrideMax: true,
                        modifierGroup: {
                            select: {
                                name: true,
                                displayName: true,
                                type: true,
                                role: true,
                                priceIsFinal: true,
                                showOnWeb: true,
                                showOnPos: true,
                                showOnSalon: true,
                                minSelections: true,
                                maxSelections: true,
                                options: {
                                    where: { isActive: true },
                                    orderBy: { sortOrder: 'asc' },
                                    select: { id: true, name: true, priceAdjustment: true, isDefault: true },
                                },
                            },
                        },
                    },
                },
            },
        });
        const queryMs = Date.now() - t0;

        // Calcular disponibilidad de todos los productos
        let availabilityMap: Map<string, any>;
        let modifierAvailMap: Map<string, any>;
        const tAvail = Date.now();
        try {
            if (isInventoryEnforced()) {
                availabilityMap = await this.availabilityService.calculateAll();
                modifierAvailMap = await this.availabilityService.calculateModifierOptionsAvailability();
            } else {
                availabilityMap = new Map();
                modifierAvailMap = new Map();
            }
            const afterAll = Date.now();
        } catch (error) {
            this.logger.error('Error calculating availability, returning all as available', error);
            availabilityMap = new Map();
            modifierAvailMap = new Map();
        }

        const enriched = products.map(p => {
            const product = this.enrichProduct(p);
            const avail = availabilityMap.get(product.id);
            if (avail) {
                product.maxQuantity = avail.maxQuantity;
                product.available = avail.available;
                product.stockAlert = avail.stockAlert || undefined;
                product.bottleneck = avail.bottleneck || undefined;
            } else {
                // Sin datos de disponibilidad → asumir disponible
                product.maxQuantity = 999;
                product.available = true;
            }

            // Enriquecer opciones de modificadores con disponibilidad
            if (product.modifiers && modifierAvailMap.size > 0) {
                for (const modifier of product.modifiers) {
                    if (modifier.options) {
                        modifier.options = modifier.options.map((opt: any) => {
                            const optAvail = modifierAvailMap.get(opt.id);
                            return {
                                ...opt,
                                available: optAvail ? optAvail.available : true,
                                maxQuantity: optAvail ? optAvail.maxQuantity : 999,
                                bottleneck: optAvail?.bottleneck || undefined
                            };
                        });
                    }
                }
            }

            return product;
        });

        const sorted = this.sortProducts(enriched);
        this.activeCache = { data: sorted, ts: Date.now(), version };
        return sorted;
    }

    async findAll() {
        const products = await this.prisma.sellingProduct.findMany({
            include: {
                variants: true,
                recipe: {
                    include: {
                        items: {
                            include: { ingredient: true }
                        }
                    }
                },
                productModifiers: {
                    include: {
                        modifierGroup: {
                            include: {
                                options: {
                                    where: { isActive: true },
                                    orderBy: { sortOrder: 'asc' }
                                }
                            }
                        }
                    },
                    orderBy: { sortOrder: 'asc' }
                }
            }
        });

        const enriched = products.map(this.enrichProduct);
        return this.sortProducts(enriched);
    }

    async findOne(id: string) {
        const product = await this.prisma.sellingProduct.findUnique({
            where: { id },
            include: {
                variants: true,
                recipe: {
                    include: { items: { include: { ingredient: true } } }
                }
            }
        });
        if (!product) return null;
        return this.enrichProduct(product);
    }

    async create(data: any) {
        const name = String(data?.name || '').trim();
        const category = String(data?.category || '').trim();
        if (!name) throw new BadRequestException('El producto necesita un nombre.');
        if (!category) throw new BadRequestException('El producto necesita una categoría.');
        this.invalidateActiveCache();
        const created = await this.prisma.sellingProduct.create({
            data: {
                ...data,
                name,
                category,
                price: data.price ?? 0,
            },
        });
        return created;
    }

    async update(id: string, data: any) {
        this.invalidateActiveCache();
        return this.prisma.sellingProduct.update({ where: { id }, data });
    }

    async remove(id: string) {
        this.invalidateActiveCache();
        return this.prisma.sellingProduct.update({ where: { id }, data: { isActive: false } });
    }

    async reorder(items: { id: string; sortOrder: number }[]) {
        this.invalidateActiveCache();
        this.logger.log(`Reordering ${items.length} products`);
        const updates = items.map(item =>
            this.prisma.sellingProduct.update({
                where: { id: item.id },
                data: { sortOrder: item.sortOrder }
            })
        );
        await this.prisma.$transaction(updates);
        return { success: true, updated: items.length };
    }

    /**
     * Elimina permanentemente un producto sin ventas y sus dependencias
     * (Recipes → RecipeItems → Variants → ProductModifiers → Product). Si tiene ventas, solo lo archiva.
     */
    async hardDelete(id: string) {
        this.logger.warn(`HARD DELETE product ${id} — this is irreversible!`);

        try {
            const result = await this.prisma.$transaction(async (tx: any) => {
            const product = await tx.sellingProduct.findUnique({
                where: { id },
                include: {
                    saleItems: { select: { id: true } },
                    variants: { select: { id: true, saleItems: { select: { id: true } } } },
                    recipe: { select: { id: true } },
                    promotions: { select: { id: true } },
                }
            });

            if (!product) {
                throw new NotFoundException(`Producto ${id} no encontrado`);
            }

            const allSaleItemIds = [
                ...product.saleItems.map((si: any) => si.id),
                ...product.variants.flatMap((v: any) => v.saleItems.map((si: any) => si.id))
            ];

            // Con ventas no se borra: se archiva para no alterar boletas, cierres ni reportes.
            if (allSaleItemIds.length > 0) {
                await tx.sellingProduct.update({ where: { id }, data: { isActive: false } });
                return { success: true, archived: true, deleted: product.name, saleItems: allSaleItemIds.length };
            }

            await tx.productVariant.deleteMany({
                where: { sellingProductId: id }
            });

            await tx.productModifier.deleteMany({
                where: { sellingProductId: id }
            });

            if (product.promotions?.length) {
                await tx.promotion.updateMany({
                    where: { targetProductId: id },
                    data: { targetProductId: null },
                });
            }

            if (product.recipe) {
                await tx.modifierOption.updateMany({
                    where: { recipeId: product.recipe.id },
                    data: { recipeId: null },
                });
                await tx.recipeItem.deleteMany({
                    where: { recipeId: product.recipe.id }
                });
                await tx.sellingProduct.update({
                    where: { id },
                    data: { recipeId: null }
                });
                await tx.recipe.delete({
                    where: { id: product.recipe.id }
                });
            }

            await tx.sellingProduct.delete({ where: { id } });

            return { success: true, deleted: product.name, saleItems: allSaleItemIds.length, variants: product.variants.length, promotionsUnlinked: product.promotions?.length || 0 };
        }, { maxWait: 10000, timeout: 30000 });

            this.invalidateActiveCache();
            return result;
        } catch (error: any) {
            throw error;
        }
    }

    /**
     * Renombra una categoría en todos los productos asociados e invalida caché.
     */
    async renameCategory(oldCategory: string, newCategory: string) {
        const from = String(oldCategory || '').trim();
        const to = String(newCategory || '').trim().toUpperCase();
        if (!from || !to) {
            throw new BadRequestException('Debes indicar la categoría actual y el nuevo nombre.');
        }

        const existingCount = await this.prisma.sellingProduct.count({
            where: { category: from },
        });
        if (existingCount === 0) {
            throw new NotFoundException(`Categoría "${from}" no encontrada.`);
        }

        if (from === to) {
            return { success: true, oldCategory: from, newCategory: to, updated: 0 };
        }

        const result = await this.prisma.sellingProduct.updateMany({
            where: { category: from },
            data: { category: to },
        });

        this.invalidateActiveCache();
        this.logger.log(`Categoría renombrada: "${from}" → "${to}" (${result.count} productos)`);
        return { success: true, oldCategory: from, newCategory: to, updated: result.count };
    }

    /**
     * Elimina permanentemente todos los productos de una categoría.
     */
    async deleteCategory(category: string) {
        this.logger.warn(`HARD DELETE all products in category "${category}"`);

        const products = await this.prisma.sellingProduct.findMany({
            where: { category },
            select: { id: true, name: true }
        });

        if (products.length === 0) {
            return { success: true, deleted: 0, category };
        }

        const results = [];
        for (const p of products) {
            try {
                await this.hardDelete(p.id);
                results.push({ id: p.id, name: p.name, status: 'deleted' });
            } catch (e: any) {
                results.push({ id: p.id, name: p.name, status: 'error', error: e.message });
            }
        }

        const failed = results.filter((r) => r.status !== 'deleted').length;
        this.invalidateActiveCache();
        return {
            success: failed === 0,
            category,
            totalProcessed: results.length,
            results
        };
    }
}
