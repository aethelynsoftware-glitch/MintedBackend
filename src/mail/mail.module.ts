import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { MailService } from './mail.service';
import { OutboxMailService } from './outbox-mail.service';
import { OutboxDispatcherService } from './outbox-dispatcher.service';

@Module({
  imports: [PrismaModule],
  providers: [
    OutboxMailService,
    OutboxDispatcherService,
    { provide: MailService, useExisting: OutboxMailService },
  ],
  exports: [MailService, OutboxDispatcherService],
})
export class MailModule {}
