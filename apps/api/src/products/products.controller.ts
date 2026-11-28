import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { RenameCategoryDto } from './dto/rename-category.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MANAGER_ROLES, Public, STAFF_ROLES } from '../auth/access';
import { Roles } from '../auth/roles.decorator';

@Controller('products')
@Roles(...MANAGER_ROLES)
export class ProductsController {
    constructor(private readonly productsService: ProductsService) { }

    @Roles(...STAFF_ROLES)
    @Get()
    findAll() {
        return this.productsService.findAll();
    }

    @Public()
    @Get('active')
    findActive(@Query('channel') channel?: string) {
        return this.productsService.findActive(channel);
    }

    // Solo autenticados — Reordenar productos (debe ir ANTES de :id)
    @UseGuards(JwtAuthGuard)
    @Patch('reorder/bulk')
    reorder(@Body() data: { items: { id: string; sortOrder: number }[] }) {
        return this.productsService.reorder(data.items);
    }

    @Roles(...STAFF_ROLES)
    @Get(':id')
    findOne(@Param('id') id: string) {
        return this.productsService.findOne(id);
    }

    // Solo autenticados — Crear producto
    @UseGuards(JwtAuthGuard)
    @Post()
    create(@Body() data: CreateProductDto) {
        return this.productsService.create(data);
    }

    // Solo autenticados — Renombrar categoría en todos los productos (debe ir ANTES de :id)
    @UseGuards(JwtAuthGuard)
    @Patch('category/rename')
    renameCategory(@Body() data: RenameCategoryDto) {
        return this.productsService.renameCategory(data.oldCategory, data.newCategory);
    }

    // Solo autenticados — Editar producto
    @UseGuards(JwtAuthGuard)
    @Patch(':id')
    update(@Param('id') id: string, @Body() data: UpdateProductDto) {
        return this.productsService.update(id, data);
    }

    // Solo autenticados — Eliminar todos los productos de una categoría (debe ir ANTES de :id)
    @UseGuards(JwtAuthGuard)
    @Delete('category/:category')
    deleteCategory(@Param('category') category: string) {
        return this.productsService.deleteCategory(category);
    }

    // Solo autenticados — Eliminar producto permanentemente
    @UseGuards(JwtAuthGuard)
    @Delete(':id')
    hardDelete(@Param('id') id: string) {
        return this.productsService.hardDelete(id);
    }
}
