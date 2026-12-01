import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { SalesController } from './sales.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryV2Module } from '../inventory-v2/inventory-v2.module';
import { ShippingModule } from '../shipping/shipping.module';
import { AvailabilityModule } from '../availability/availability.module';
import { TuuModule } from '../payments/tuu.module';
import { StoreSettingsModule } from '../store-settings/store-settings.module';
import { PromotionsModule } from '../promotions/promotions.module';

@Module({
    imports: [InventoryModule, InventoryV2Module, ShippingModule, AvailabilityModule, TuuModule, StoreSettingsModule, PromotionsModule],
    controllers: [SalesController],
    providers: [SalesService],
    exports: [SalesService],
})
export class SalesModule { }
