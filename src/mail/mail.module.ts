import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { MailService } from './mail.service';
import { OutboxMailService } from './outbox-mail.service';

@Module({
  imports: [PrismaModule],
  providers: [
    OutboxMailService,
    { provide: MailService, useExisting: OutboxMailService },
  ],
  exports: [MailService],
})
export class MailModule {}
