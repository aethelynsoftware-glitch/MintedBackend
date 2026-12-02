import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CartService } from '../cart/cart.service';
import { CART_COOKIE_NAME, clearCartCookieOptions } from '../cart/cart-cookie';
import { validateEnvironment } from '../config/env.validation';
import type { AuthenticatedRequest } from './auth.guard';
import { OptionalAuth, Public } from './auth.decorators';
import { AuthService, AuthSession } from './auth.service';
import { CsrfService } from './csrf.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { Body } from '@nestjs/common';

// El carrito y el login comparten el ámbito /api/v1: así el navegador envía
// access, refresh, CSRF y cart_session_id a todas las rutas que los necesitan.
const AUTH_COOKIE_PATH = '/api/v1';
const REFRESH_COOKIE_PATH = '/api/v1/auth';
const CSRF_COOKIE_PATH = '/api/v1';

type RequestWithCookies = Omit<Request, 'cookies'> & {
  cookies?: Record<string, unknown>;
};

@Controller('auth')
export class AuthController {
  private readonly environment = validateEnvironment(process.env);

  constructor(
    private readonly authService: AuthService,
    private readonly csrfService: CsrfService,
    private readonly cartService: CartService,
  ) {}

  @Get('csrf')
  @OptionalAuth()
  async getCsrfToken(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const familyId =
      request.user?.familyId ??
      (await this.authService.activeRefreshFamily(
        this.getCookie(request, 'minted_refresh'),
      ));
    const csrfToken = this.csrfService.createToken(familyId ?? null);
    response.cookie(
      'minted_csrf',
      csrfToken,
      this.csrfCookieOptions(familyId !== undefined),
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return { csrfToken };
  }

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.register(dto);
    const csrfToken = this.setSessionCookies(response, session);
    await this.mergeGuestCart(request, session.user.id, response);
    return { user: session.user, csrfToken };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.login(dto);
    const csrfToken = this.setSessionCookies(response, session);
    await this.mergeGuestCart(request, session.user.id, response);
    return { user: session.user, csrfToken };
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.refresh(
      this.getCookie(request, 'minted_refresh'),
    );
    const csrfToken = this.setSessionCookies(response, session);
    return { user: session.user, csrfToken };
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logout(this.getCookie(request, 'minted_refresh'));
    this.clearSessionCookies(response);
  }

  @Get('me')
  getCurrentUser(@Req() request: AuthenticatedRequest) {
    return this.authService.getCurrentUser(request.user!.id);
  }

  private async mergeGuestCart(
    request: Request,
    userId: string,
    response: Response,
  ): Promise<void> {
    const sessionToken = this.getCookie(request, CART_COOKIE_NAME);
    if (!sessionToken) {
      return;
    }
    const merged = await this.cartService.mergeGuestCartIntoUser(
      userId,
      sessionToken,
    );
    if (merged) {
      response.clearCookie(CART_COOKIE_NAME, clearCartCookieOptions());
    }
  }

  private setSessionCookies(response: Response, session: AuthSession): string {
    const cookieSettings = {
      secure: this.environment.NODE_ENV !== 'development',
      sameSite: 'lax' as const,
      path: AUTH_COOKIE_PATH,
      ...(this.environment.COOKIE_DOMAIN
        ? { domain: this.environment.COOKIE_DOMAIN }
        : {}),
    };
    response.cookie('minted_access', session.accessToken, {
      ...cookieSettings,
      httpOnly: true,
      maxAge: 15 * 60 * 1000,
    });
    response.cookie('minted_refresh', session.refreshToken, {
      ...cookieSettings,
      path: REFRESH_COOKIE_PATH,
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    response.clearCookie('minted_refresh', {
      ...cookieSettings,
      httpOnly: true,
    });
    const csrfToken = this.csrfService.createToken(session.familyId);
    response.cookie('minted_csrf', csrfToken, this.csrfCookieOptions(true));
    return csrfToken;
  }

  private clearSessionCookies(response: Response): void {
    const settings = {
      secure: this.environment.NODE_ENV !== 'development',
      sameSite: 'lax' as const,
      path: AUTH_COOKIE_PATH,
      ...(this.environment.COOKIE_DOMAIN
        ? { domain: this.environment.COOKIE_DOMAIN }
        : {}),
    };
    response.clearCookie('minted_access', { ...settings, httpOnly: true });
    response.clearCookie('minted_refresh', {
      ...settings,
      path: REFRESH_COOKIE_PATH,
      httpOnly: true,
    });
    response.clearCookie('minted_refresh', { ...settings, httpOnly: true });
    response.clearCookie('minted_csrf', {
      ...settings,
      path: CSRF_COOKIE_PATH,
      httpOnly: false,
    });
  }

  private csrfCookieOptions(sessionBound = false) {
    return {
      httpOnly: false,
      secure: this.environment.NODE_ENV !== 'development',
      sameSite: 'lax' as const,
      path: CSRF_COOKIE_PATH,
      maxAge: sessionBound ? 7 * 24 * 60 * 60 * 1000 : 15 * 60 * 1000,
      ...(this.environment.COOKIE_DOMAIN
        ? { domain: this.environment.COOKIE_DOMAIN }
        : {}),
    };
  }

  private getCookie(
    request: Request | AuthenticatedRequest,
    name: string,
  ): string | undefined {
    const cookie = (request as RequestWithCookies).cookies?.[name];
    return typeof cookie === 'string' ? cookie : undefined;
  }
}
