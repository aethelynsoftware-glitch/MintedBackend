import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { OptionalAuth } from '../auth/auth.decorators';
import { resolveClientIp } from '../config/client-ip';
import {
  CART_COOKIE_NAME,
  cartCookieOptions,
  clearCartCookieOptions,
} from './cart-cookie';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { CartItemIdDto } from './dto/cart-item-id.dto';
import { UpdateCartItemQuantityDto } from './dto/update-cart-item-quantity.dto';
import {
  CartLineResponse,
  CartRequestContext,
  CartResult,
  CartService,
} from './cart.service';

@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  @OptionalAuth()
  getCart(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setCartHeaders(response);
    return this.applySessionCookie(
      this.cartService.getCart(this.toContext(request)),
      response,
    );
  }

  @Get('items/:itemId')
  @OptionalAuth()
  getItem(
    @Param() params: CartItemIdDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CartLineResponse> {
    this.setCartHeaders(response);
    return this.cartService.getItem(this.toContext(request), params.itemId);
  }

  @Post('items')
  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  addItem(
    @Body() dto: AddCartItemDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setCartHeaders(response);
    return this.applySessionCookie(
      this.cartService.addItem(this.toContext(request), dto),
      response,
    );
  }

  @Patch('items/:itemId')
  @OptionalAuth()
  updateItem(
    @Param() params: CartItemIdDto,
    @Body() dto: UpdateCartItemQuantityDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setCartHeaders(response);
    return this.applySessionCookie(
      this.cartService.updateItemQuantity(
        this.toContext(request),
        params.itemId,
        dto.quantity,
      ),
      response,
    );
  }

  @Delete('items/:itemId')
  @OptionalAuth()
  removeItem(
    @Param() params: CartItemIdDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.setCartHeaders(response);
    return this.applySessionCookie(
      this.cartService.removeItem(this.toContext(request), params.itemId),
      response,
    );
  }

  @Delete()
  @OptionalAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async clearCart(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    this.setCartHeaders(response);
    const result = await this.applySessionCookie(
      this.cartService.clearCart(this.toContext(request)),
      response,
    );
    void result;
  }

  private setCartHeaders(response: Response): void {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Vary', 'Cookie');
  }

  private toContext(request: AuthenticatedRequest): CartRequestContext {
    const cookie = request.cookies?.[CART_COOKIE_NAME];
    return {
      userId: request.user?.id,
      sessionToken: typeof cookie === 'string' ? cookie : undefined,
      ip: resolveClientIp(request),
    };
  }

  private async applySessionCookie(
    pending: Promise<CartResult>,
    response: Response,
  ): Promise<CartResponseValue> {
    const result = await pending;
    if (result.sessionToken) {
      response.cookie(
        CART_COOKIE_NAME,
        result.sessionToken,
        cartCookieOptions(),
      );
    } else if (result.clearSessionCookie) {
      response.clearCookie(CART_COOKIE_NAME, clearCartCookieOptions());
    }
    return result.cart;
  }
}

type CartResponseValue = CartResult['cart'];
