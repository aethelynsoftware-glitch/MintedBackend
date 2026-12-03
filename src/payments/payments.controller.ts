import type { RawBodyRequest } from '@nestjs/common';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import type { Request, Response } from 'express';
import { OptionalAuth, Public } from '../auth/auth.decorators';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { normalizeGuestAccessHeader } from '../orders/guest-access';
import { PaymentsService } from './payments.service';
import { QrPaymentsService } from './qr-payments.service';

class CreatePaymentIntentDto {
  @IsUUID() orderId!: string;
}

class SimulateQrPaymentDto {
  @IsUUID('4') qrId!: string;
}

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly qrPayments: QrPaymentsService,
  ) {}

  @Post('qr/mock-webhook')
  @OptionalAuth()
  @HttpCode(200)
  simulateQrPayment(
    @Body() dto: SimulateQrPaymentDto,
    @Req() req: AuthenticatedRequest,
    @Headers('x-order-access-token') token: string | string[] | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.qrPayments.simulateApproval(
      dto.qrId,
      req.user?.id,
      normalizeGuestAccessHeader(token),
    );
  }

  @Post('create-intent')
  @OptionalAuth()
  @HttpCode(200)
  create(
    @Body() dto: CreatePaymentIntentDto,
    @Req() req: AuthenticatedRequest,
    @Headers('x-order-access-token') token: string | string[] | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    return this.payments.createIntent(
      dto.orderId,
      req.user?.id,
      normalizeGuestAccessHeader(token),
    );
  }

  @Post('webhook')
  @Public()
  @HttpCode(200)
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    return this.payments.webhook(req.rawBody, signature);
  }
}
