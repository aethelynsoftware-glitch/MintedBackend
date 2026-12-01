import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PaymentsService } from './payments/payments.service';
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    const result = await app.get(PaymentsService).retryPendingRefunds();
    process.stdout.write(
      `refund processed=${result.processed} failed=${result.failed}\n`,
    );
    if (result.failed) process.exitCode = 1;
  } finally {
    await app.close();
  }
}
main().catch(() => {
  process.stderr.write('refund dispatch failed\n');
  process.exitCode = 1;
});
