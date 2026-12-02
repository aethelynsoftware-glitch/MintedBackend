import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { OrderExpirationService } from './orders/order-expiration.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const released = await app.get(OrderExpirationService).expireDueOrders(100);
    process.stdout.write(`orders expired=${released}\n`);
  } finally {
    await app.close();
  }
}

main().catch(() => {
  process.stderr.write('order expiration failed\n');
  process.exitCode = 1;
});
