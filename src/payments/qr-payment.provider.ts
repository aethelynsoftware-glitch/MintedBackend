import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { Prisma } from '../../generated/prisma/client';
import { validateEnvironment } from '../config/env.validation';

export const BANCO_ECONOMICO_QR_MOCK = 'banco_economico_qr_mock';
export const QR_MERCHANT = 'MINTED - Banco Económico S.A.';

interface QrOrderQuote {
  orderNumber: string;
  totalUsd: Prisma.Decimal;
}

export interface QrCharge {
  qrId: string;
  qrProvider: string;
  qrAmount: Prisma.Decimal;
  qrCurrency: string;
  qrMerchant: string;
  qrImageDataUrl: string;
  qrExpiresAt: Date;
}

export interface QrApproval {
  eventId: string;
  qrId: string;
  provider: string;
  amount: string;
  currency: string;
  bankReference: string;
}

export abstract class QrPaymentProvider {
  abstract createCharge(quote: QrOrderQuote): Promise<QrCharge>;
  abstract canSimulate(providerId: string | null): boolean;
}

@Injectable()
export class BancoEconomicoQrMockService implements QrPaymentProvider {
  private readonly environment = validateEnvironment(process.env);

  get enabled(): boolean {
    return (
      this.environment.NODE_ENV !== 'production' &&
      (this.environment.QR_MOCK_ENABLED === 'true' ||
        (this.environment.QR_MOCK_ENABLED === undefined &&
          this.environment.NODE_ENV === 'development'))
    );
  }

  canSimulate(providerId: string | null): boolean {
    return providerId === BANCO_ECONOMICO_QR_MOCK && this.enabled;
  }

  async createCharge(quote: QrOrderQuote): Promise<QrCharge> {
    if (!this.enabled)
      throw new ServiceUnavailableException('Pago QR no configurado');
    const id = randomUUID();
    const currency = 'BOB';
    const amount = quote.totalUsd
      .mul(this.environment.QR_MOCK_BOB_PER_USD)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (!amount.gt(0))
      throw new ServiceUnavailableException(
        'El importe es insuficiente para pago QR',
      );
    const expiresAt = new Date(
      Date.now() + this.environment.QR_MOCK_TTL_MINUTES * 60_000,
    );
    const svg = await QRCode.toString(
      JSON.stringify({
        demo: true,
        qrId: id,
        amount: amount.toFixed(2),
        currency,
        reference: quote.orderNumber,
        merchant: QR_MERCHANT,
        expiresAt: expiresAt.toISOString(),
      }),
      { type: 'svg', errorCorrectionLevel: 'M', margin: 4 },
    );
    return {
      qrId: id,
      qrProvider: BANCO_ECONOMICO_QR_MOCK,
      qrAmount: amount,
      qrCurrency: currency,
      qrMerchant: QR_MERCHANT,
      qrImageDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
      qrExpiresAt: expiresAt,
    };
  }

  simulateApproval(
    qrId: string,
    amount: Prisma.Decimal,
    currency: string,
  ): QrApproval {
    return {
      eventId: `approved-${qrId}`,
      qrId,
      provider: BANCO_ECONOMICO_QR_MOCK,
      amount: amount.toFixed(2),
      currency,
      bankReference: `BANEC-MOCK-${qrId.toUpperCase()}`,
    };
  }
}
