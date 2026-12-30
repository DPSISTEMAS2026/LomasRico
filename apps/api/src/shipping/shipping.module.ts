import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { ShippingService } from './shipping.service';
import { ShippingController } from './shipping.controller';

@Module({
    imports: [MailModule],
    controllers: [ShippingController],
    providers: [ShippingService],
    exports: [ShippingService],
})
export class ShippingModule { }
