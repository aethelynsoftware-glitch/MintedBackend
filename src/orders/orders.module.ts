import { Module } from '@nestjs/common';
import { OrderStateTransitionService } from './order-state-transition.service';

@Module({
  providers: [OrderStateTransitionService],
  exports: [OrderStateTransitionService],
})
export class OrdersModule {}
