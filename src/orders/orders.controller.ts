import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UnauthorizedException,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { OptionalAuth } from '../auth/auth.decorators';
import { CART_COOKIE_NAME } from '../cart/cart-cookie';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrderNumberParamDto } from './dto/order-number-param.dto';
import { OrderHistoryQueryDto } from './dto/order-history-query.dto';
import { normalizeGuestAccessHeader } from './guest-access';
import { normalizeIdempotencyKey } from './idempotency';
import { OrderRequestContext, OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @OptionalAuth()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key')
    idempotencyHeader: string | string[] | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setOrderHeaders(response);
    return this.ordersService.createOrder(
      this.toContext(request),
      dto,
      normalizeIdempotencyKey(idempotencyHeader),
    );
  }

  @Get('my-orders')
  history(
    @Query() query: OrderHistoryQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setOrderHeaders(response);
    if (!request.user)
      throw new UnauthorizedException('Autenticación requerida');
    return this.ordersService.getOrderHistory(request.user.id, query);
  }

  @Get(':orderNumber')
  @OptionalAuth()
  get(
    @Param() params: OrderNumberParamDto,
    @Headers('x-order-access-token')
    guestAccessHeader: string | string[] | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setOrderHeaders(response);
    return this.ordersService.getOrder(
      this.toContext(request),
      params.orderNumber,
      normalizeGuestAccessHeader(guestAccessHeader),
    );
  }

  private setOrderHeaders(response: Response): void {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Vary', 'Cookie, X-Order-Access-Token');
  }

  private toContext(request: AuthenticatedRequest): OrderRequestContext {
    const cookie = request.cookies?.[CART_COOKIE_NAME];
    return {
      userId: request.user?.id,
      userEmail: request.user?.email,
      sessionToken: typeof cookie === 'string' ? cookie : undefined,
    };
  }
}
