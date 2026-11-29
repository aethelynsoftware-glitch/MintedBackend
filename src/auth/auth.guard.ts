import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

export interface AuthPayload {
  userId: string;
  email: string;
  role: 'CUSTOMER' | 'ADMIN';
}

export type AuthenticatedRequest = Omit<Request, 'cookies'> & {
  cookies?: Record<string, unknown>;
  user?: AuthPayload;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = request.cookies?.['minted_access'];

    if (typeof token !== 'string') {
      throw new UnauthorizedException('Autenticación requerida');
    }

    try {
      const payload = await this.jwtService.verifyAsync<
        Record<string, unknown>
      >(token, { algorithms: ['HS256'] });
      if (
        typeof payload.userId !== 'string' ||
        typeof payload.email !== 'string' ||
        (payload.role !== 'CUSTOMER' && payload.role !== 'ADMIN')
      ) {
        throw new UnauthorizedException('Autenticación requerida');
      }
      request.user = {
        userId: payload.userId,
        email: payload.email,
        role: payload.role,
      };
    } catch {
      throw new UnauthorizedException('Autenticación requerida');
    }

    return true;
  }
}
