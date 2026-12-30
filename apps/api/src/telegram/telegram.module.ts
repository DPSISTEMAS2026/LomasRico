import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { InventoryV2Module } from '../inventory-v2/inventory-v2.module';
import { ShiftsModule } from '../shifts/shifts.module';
import { StoreSettingsModule } from '../store-settings/store-settings.module';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramController } from './telegram.controller';
import { TelegramNotifierService } from './telegram-notifier.service';
import { TelegramOrdersService } from './telegram-orders.service';
import { TelegramStoreService } from './telegram-store.service';

@Global()
@Module({
    imports: [DatabaseModule, ShiftsModule, InventoryV2Module, StoreSettingsModule],
    controllers: [TelegramController],
    providers: [TelegramNotifierService, TelegramStoreService, TelegramOrdersService, TelegramBotService],
    exports: [TelegramNotifierService, TelegramStoreService, TelegramOrdersService, TelegramBotService],
})
export class TelegramModule {}
