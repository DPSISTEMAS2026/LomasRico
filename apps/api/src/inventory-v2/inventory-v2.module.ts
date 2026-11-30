import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { MailModule } from '../mail/mail.module';
import { ConsumptionEngineService } from './consumption-engine.service';
import { InventoryAlertsService } from './inventory-alerts.service';
import { InventoryV2Controller } from './inventory-v2.controller';

@Module({
    imports: [MailModule, AvailabilityModule],
    controllers: [InventoryV2Controller],
    providers: [ConsumptionEngineService, InventoryAlertsService],
    exports: [ConsumptionEngineService, InventoryAlertsService],
})
export class InventoryV2Module {}
