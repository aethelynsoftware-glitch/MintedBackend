import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service';
import { CsrfService } from './csrf.service';

type RequestWithCookies = Omit<Request, 'cookies'> & {
  cookies?: Record<string, unknown>;
  user?: { id: string };
};

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly csrfService: CsrfService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithCookies>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) {
      return true;
    }

    if (
      request.method.toUpperCase() === 'POST' &&
      request.path === '/api/v1/payments/webhook'
    ) {
      return true;
    }

    const cookieToken = request.cookies?.['minted_csrf'];
    const headerToken = request.header('X-CSRF-Token');
    let expectedFamilyId: string | null = null;
    const usesPreAuthenticationCsrf =
      request.path.endsWith('/auth/login') ||
      request.path.endsWith('/auth/register');
    const requiresSessionBinding =
      !usesPreAuthenticationCsrf &&
      (request.path.endsWith('/auth/refresh') ||
        request.path.endsWith('/auth/logout') ||
        request.user !== undefined);

    if (requiresSessionBinding) {
      const refreshToken = request.cookies?.['minted_refresh'];
      if (typeof refreshToken !== 'string') {
        return false;
      }

      const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
      const token = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true },
      });
      if (!token) {
        return false;
      }
      expectedFamilyId = token.familyId;
    }

    return this.csrfService.isValid(
      typeof cookieToken === 'string' ? cookieToken : undefined,
      headerToken,
      expectedFamilyId,
    );
  }
}
