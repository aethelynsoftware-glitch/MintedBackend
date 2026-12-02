import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../database/prisma.service';
import { JwtAuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';

describe('authorization guards', () => {
  const request = {
    cookies: { minted_access: 'signed-token' },
    user: undefined,
  };
  const context = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const getAllAndOverride = jest.fn();
  const reflector = { getAllAndOverride } as unknown as Reflector;
  const verifyAsync = jest.fn();
  const findUnique = jest.fn();
  const jwtService = { verifyAsync } as unknown as JwtService;
  const prisma = {
    user: { findUnique },
  } as unknown as PrismaService;
  const jwtGuard = new JwtAuthGuard(jwtService, prisma, reflector);

  beforeEach(() => {
    jest.clearAllMocks();
    request.user = undefined;
    getAllAndOverride.mockReturnValue(false);
    verifyAsync.mockResolvedValue({
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'person@example.com',
      role: 'ADMIN',
      familyId: '00000000-0000-4000-8000-000000000002',
    });
  });

  it('rejects a valid token when the user no longer exists', async () => {
    findUnique.mockResolvedValue(null);

    await expect(jwtGuard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('does not authorize when PostgreSQL role lookup fails', async () => {
    const databaseError = new Error('database unavailable');
    findUnique.mockRejectedValue(databaseError);

    await expect(jwtGuard.canActivate(context)).rejects.toBe(databaseError);
  });

  it('uses the current database role instead of the token role', async () => {
    findUnique.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      email: 'person@example.com',
      role: 'CUSTOMER',
    });
    await jwtGuard.canActivate(context);

    getAllAndOverride.mockReturnValue(['ADMIN']);
    const rolesGuard = new RolesGuard(reflector);
    expect(() => rolesGuard.canActivate(context)).toThrow(ForbiddenException);
  });
  it('rejects signed tokens without a valid session family claim', async () => {
    verifyAsync.mockResolvedValue({
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'person@example.com',
      role: 'ADMIN',
    });
    await expect(jwtGuard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });
});
