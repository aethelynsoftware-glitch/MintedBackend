import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { validateEnvironment } from '../config/env.validation';
import type { AuthenticatedRequest } from './auth.guard';
import { Public } from './auth.decorators';
import { AuthService, AuthSession } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import { CsrfService } from './csrf.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { Body } from '@nestjs/common';

const AUTH_COOKIE_PATH = '/api/v1/auth';

type RequestWithCookies = Omit<Request, 'cookies'> & {
  cookies?: Record<string, unknown>;
};

@Controller('auth')
export class AuthController {
  private readonly environment = validateEnvironment(process.env);

  constructor(
    private readonly authService: AuthService,
    private readonly csrfService: CsrfService,
  ) {}

  @Get('csrf')
  @Public()
  getCsrfToken(@Res({ passthrough: true }) response: Response) {
    const csrfToken = this.csrfService.createToken();
    response.cookie('minted_csrf', csrfToken, this.csrfCookieOptions());
    return { csrfToken };
  }

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.register(dto);
    const csrfToken = this.setSessionCookies(response, session);
    return { user: session.user, csrfToken };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.login(dto);
    const csrfToken = this.setSessionCookies(response, session);
    return { user: session.user, csrfToken };
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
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
  @UseGuards(CsrfGuard)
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
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    const csrfToken = this.csrfService.createToken(session.familyId);
    response.cookie('minted_csrf', csrfToken, this.csrfCookieOptions());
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
    response.clearCookie('minted_refresh', { ...settings, httpOnly: true });
    response.clearCookie('minted_csrf', { ...settings, httpOnly: false });
  }

  private csrfCookieOptions() {
    return {
      httpOnly: false,
      secure: this.environment.NODE_ENV !== 'development',
      sameSite: 'lax' as const,
      path: AUTH_COOKIE_PATH,
      maxAge: 15 * 60 * 1000,
      ...(this.environment.COOKIE_DOMAIN
        ? { domain: this.environment.COOKIE_DOMAIN }
        : {}),
    };
  }

  private getCookie(request: Request, name: string): string | undefined {
    const cookie = (request as RequestWithCookies).cookies?.[name];
    return typeof cookie === 'string' ? cookie : undefined;
  }
}
