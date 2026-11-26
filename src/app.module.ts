import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './database/prisma.module';
import { HealthController } from './health.controller';
import { OrdersModule } from './orders/orders.module';

@Module({
  imports: [PrismaModule, OrdersModule],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
