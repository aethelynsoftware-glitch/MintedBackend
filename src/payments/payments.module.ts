import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import {
  BancoEconomicoQrMockService,
  QrPaymentProvider,
} from './qr-payment.provider';
import { QrPaymentsService } from './qr-payments.service';
@Module({
  imports: [PrismaModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    QrPaymentsService,
    BancoEconomicoQrMockService,
    { provide: QrPaymentProvider, useExisting: BancoEconomicoQrMockService },
  ],
  exports: [PaymentsService, QrPaymentProvider],
})
export class PaymentsModule {}
