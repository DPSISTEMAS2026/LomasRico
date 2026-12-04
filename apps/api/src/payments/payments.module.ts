import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { InventoryV2Module } from '../inventory-v2/inventory-v2.module';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { KitchenModule } from '../kitchen/kitchen.module';
import { DatabaseModule } from '../database/database.module';
import { ShippingModule } from '../shipping/shipping.module';
import { MailModule } from '../mail/mail.module';
import { TuuModule } from './tuu.module';
import { StoreSettingsModule } from '../store-settings/store-settings.module';
import { SalesModule } from '../sales/sales.module';
import { TerminalFinalizeService } from './terminal-finalize.service';

@Module({
    imports: [KitchenModule, DatabaseModule, ShippingModule, MailModule, TuuModule, StoreSettingsModule, AvailabilityModule, InventoryV2Module, SalesModule],
    controllers: [PaymentsController],
    providers: [PaymentsService, TerminalFinalizeService],
    exports: [PaymentsService],
})
export class PaymentsModule { }
