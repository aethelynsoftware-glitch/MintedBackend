import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { CsrfService } from './csrf.service';

type RequestWithCookies = Omit<Request, 'cookies'> & {
  cookies?: Record<string, unknown>;
};

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly csrfService: CsrfService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithCookies>();
    const cookieToken = request.cookies?.['minted_csrf'];
    const headerToken = request.header('X-CSRF-Token');

    return this.csrfService.isValid(
      typeof cookieToken === 'string' ? cookieToken : undefined,
      headerToken,
    );
  }
}
