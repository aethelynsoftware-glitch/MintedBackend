import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './database/prisma.module';
import { HealthController } from './health.controller';
import { OrdersModule } from './orders/orders.module';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { ProductsModule } from './products/products.module';
import { CartModule } from './cart/cart.module';
import { PaymentsModule } from './payments/payments.module';
import { AdminProductsModule } from './admin-products/admin-products.module';
import { AdminOrdersModule } from './admin-orders/admin-orders.module';
import { AdminAnalyticsModule } from './admin-analytics/admin-analytics.module';
import { StoreSettingsModule } from './store-settings/store-settings.module';

@Module({
  imports: [
    PrismaModule,
    AdminProductsModule,
    AdminOrdersModule,
    AdminAnalyticsModule,
    StoreSettingsModule,
    PaymentsModule,
    OrdersModule,
    AuthModule,
    ProductsModule,
    CartModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
  ],
  controllers: [AppController, HealthController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
