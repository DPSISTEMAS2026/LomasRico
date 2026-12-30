import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AccessGuard } from './auth/access.guard';

// Core Modules
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';

// Feature Modules (Ordered by Dependency/Flow)
import { InventoryModule } from './inventory/inventory.module';         // 1. Stock & Items
import { InventoryV2Module } from './inventory-v2/inventory-v2.module';   // 1b. Fichas, Consumo & Avisos
import { ShippingModule } from './shipping/shipping.module';             // 3. Logistics
import { PaymentsModule } from './payments/payments.module';             // 4. Payments (Simulated)
import { SalesModule } from './sales/sales.module';                     // 5. Transactions
import { ProductsModule } from './products/products.module';               // 6. Products Management
import { StatsModule } from './stats/stats.module';                     // 7. Business Analytics
import { KitchenModule } from './kitchen/kitchen.module';               // 8. KDS & Production
import { BotModule } from './bot/bot.module';
import { CashiersModule } from './cashiers/cashiers.module';           // 9. Cashiers Management
import { ShiftsModule } from './shifts/shifts.module';                 // 10. Cash Shifts
import { WhatsAppModule } from './whatsapp/whatsapp.module';
import { BannersModule } from './banners/banners.module';
import { ModifiersModule } from './modifiers/modifiers.module';
import { PromotionsModule } from './promotions/promotions.module';
import { ExternalOrdersModule } from './external-orders/external-orders.module';
import { AvailabilityModule } from './availability/availability.module';
import { TablesModule } from './tables/tables.module';
import { MailModule } from './mail/mail.module';
import { MediaModule } from './media/media.module';
import { AuditModule } from './audit/audit.module';
import { DeliveryModule } from './delivery/delivery.module';
import { StoreSettingsModule } from './store-settings/store-settings.module';
import { TelegramModule } from './telegram/telegram.module';

// App Root
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DatabaseModule,
    AuthModule,
    UsersModule,
    InventoryModule,
    InventoryV2Module,
    ShippingModule,
    PaymentsModule,
    ProductsModule,
    StatsModule,
    SalesModule,
    KitchenModule,
    BotModule,
    CashiersModule,
    ShiftsModule,
    WhatsAppModule,
    BannersModule,
    ModifiersModule,
    PromotionsModule,
    ExternalOrdersModule,
    AvailabilityModule,
    TablesModule,
    MailModule,
    MediaModule,
    AuditModule,
    DeliveryModule,
    StoreSettingsModule,
    TelegramModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: AccessGuard }],
})
export class AppModule { }
