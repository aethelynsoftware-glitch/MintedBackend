import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { guestAccessTokenMatches } from '../orders/guest-access';
import {
  BANCO_ECONOMICO_QR_MOCK,
  BancoEconomicoQrMockService,
  QrApproval,
} from './qr-payment.provider';

@Injectable()
export class QrPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mockProvider: BancoEconomicoQrMockService,
  ) {}

  async simulateApproval(
    qrId: string,
    userId: string | undefined,
    guestToken: string | undefined,
  ) {
    if (!this.mockProvider.enabled) throw new NotFoundException();
    const order = await this.prisma.order.findUnique({
      where: { qrId },
      select: {
        qrProvider: true,
        qrAmount: true,
        qrCurrency: true,
        userId: true,
        guestAccessTokenHash: true,
      },
    });
    if (
      order?.qrProvider !== BANCO_ECONOMICO_QR_MOCK ||
      !order.qrAmount ||
      !order.qrCurrency ||
      (userId
        ? order.userId !== userId
        : order.userId !== null ||
          !guestAccessTokenMatches(guestToken, order.guestAccessTokenHash))
    ) {
      throw new NotFoundException('Pago QR no encontrado');
    }
    return this.applyApproval(
      this.mockProvider.simulateApproval(
        qrId,
        order.qrAmount,
        order.qrCurrency,
      ),
    );
  }

  // The caller verifies and normalizes the provider event before reconciling it.
  applyApproval(approval: QrApproval) {
    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM orders WHERE qr_id = ${approval.qrId} FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Pago QR no encontrado');
      const order = await tx.order.findUniqueOrThrow({
        where: { id: locked.id },
      });
      if (
        order.paymentMethod !== 'QR_BANCO_ECONOMICO' ||
        order.qrProvider !== approval.provider ||
        order.qrAmount?.toFixed(2) !== approval.amount ||
        order.qrCurrency !== approval.currency
      ) {
        throw new ConflictException('El pago no coincide con la orden');
      }
      if (
        order.paymentStatus === 'PAID' &&
        order.qrBankReference === approval.bankReference
      ) {
        return {
          status: 'PAID',
          bankReference: approval.bankReference,
        } as const;
      }
      const now = new Date();
      if (!order.qrExpiresAt || order.qrExpiresAt <= now) {
        throw new ConflictException('El código QR ha expirado');
      }
      if (
        order.paymentStatus !== 'PENDING' ||
        order.fulfillmentStatus !== 'PENDING' ||
        !order.stockDeductedAt ||
        order.stockReleasedAt
      ) {
        throw new ConflictException('Orden no disponible para pago');
      }
      await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: 'PAID',
          fulfillmentStatus: 'PROCESSING',
          qrBankReference: approval.bankReference,
          qrPaidAt: now,
        },
      });
      await tx.paymentEvent.create({
        data: {
          orderId: order.id,
          provider: approval.provider,
          providerEventId: approval.eventId,
          eventType: 'qr.approved',
          payload: { ...approval },
          processedAt: now,
        },
      });
      return { status: 'PAID', bankReference: approval.bankReference } as const;
    });
  }
}
