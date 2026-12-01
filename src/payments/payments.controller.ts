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

class CreatePaymentIntentDto {
  @IsUUID() orderId!: string;
}

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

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
