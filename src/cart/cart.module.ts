import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';
import { GuestCartRateLimiter } from './guest-cart-rate-limiter';

@Module({
  imports: [PrismaModule],
  controllers: [CartController],
  providers: [CartService, GuestCartRateLimiter],
  exports: [CartService],
})
export class CartModule {}
