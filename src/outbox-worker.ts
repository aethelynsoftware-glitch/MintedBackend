import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { OutboxDispatcherService } from './mail/outbox-dispatcher.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    const result = await app.get(OutboxDispatcherService).dispatchBatch();
    process.stdout.write(`mail sent=${result.sent} failed=${result.failed}\n`);
    if (result.failed) process.exitCode = 1;
  } finally {
    await app.close();
  }
}
main().catch(() => {
  process.stderr.write('mail dispatch failed\n');
  process.exitCode = 1;
});
