import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { MailModule } from '../mail/mail.module';
import { PaymentsModule } from '../payments/payments.module';
import { OrderExpirationService } from './order-expiration.service';
import { OrderStateTransitionService } from './order-state-transition.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [PrismaModule, MailModule, PaymentsModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderExpirationService,
    OrderStateTransitionService,
  ],
  exports: [OrdersService, OrderExpirationService, OrderStateTransitionService],
})
export class OrdersModule {}
