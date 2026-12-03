import { requireValue } from '../../test/type-helpers';
import * as argon2 from 'argon2';
import { JwtService } from '@nestjs/jwt';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthService } from './auth.service';

jest.mock('argon2', () => ({
  hash: jest.fn().mockResolvedValue('$argon2id$rehashed'),
  verify: jest.fn(),
  needsRehash: jest.fn(),
}));

describe('AuthService', () => {
  const user = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'person@example.com',
    passwordHash: '$argon2id$stored-hash',
    firstName: 'Test',
    lastName: 'Person',
    phone: null,
    role: 'CUSTOMER' as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const transaction = {
    refreshToken: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'refresh-row-id' }),
      update: jest.fn(),
    },
  };
  const transactionCommitted = jest.fn();
  const createUser = jest.fn();
  const findFirst = jest.fn();
  const updateUser = jest.fn();
  const prisma = {
    refreshToken: transaction.refreshToken,
    user: {
      create: createUser,
      findFirst,
      update: updateUser,
    },
    $transaction: jest.fn(
      async (callback: (tx: typeof transaction) => Promise<unknown>) => {
        const result = await callback(transaction);
        transactionCommitted();
        return result;
      },
    ),
  } as unknown as PrismaService;
  const signAsync = jest.fn().mockResolvedValue('signed-access-token');
  const jwtService = {
    signAsync,
  } as unknown as JwtService;
  const service = new AuthService(prisma, jwtService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes email and rehashes after a successful login when needed', async () => {
    findFirst.mockResolvedValue(user);
    jest.mocked(argon2.verify).mockResolvedValue(true);
    jest.mocked(argon2.needsRehash).mockReturnValue(true);
    updateUser.mockResolvedValue(user);

    const result = await service.login({
      email: '  PERSON@EXAMPLE.COM ',
      password: 'valid-password-123',
    });

    expect(findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'person@example.com', mode: 'insensitive' } },
    });
    expect(argon2.needsRehash).toHaveBeenCalledWith(
      user.passwordHash,
      expect.objectContaining({
        memoryCost: 19_456,
        timeCost: 2,
        parallelism: 1,
      }),
    );
    expect(updateUser).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { passwordHash: '$argon2id$rehashed' },
    });
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(result.accessToken).toBe('signed-access-token');
    expect(signAsync).toHaveBeenCalledWith({
      userId: user.id,
      email: user.email,
      role: user.role,
      familyId: result.familyId,
    });
  });

  it('verifies a dummy hash for an unknown account and returns generic credentials error', async () => {
    findFirst.mockResolvedValue(null);
    jest.mocked(argon2.verify).mockResolvedValue(false);

    await expect(
      service.login({
        email: 'unknown@example.com',
        password: 'valid-password-123',
      }),
    ).rejects.toThrow(
      new UnauthorizedException('Email o contraseña incorrectos'),
    );

    expect(argon2.verify).toHaveBeenCalledWith(
      expect.stringContaining('$argon2id$v=19$m=19456,t=2,p=1$'),
      'valid-password-123',
    );
    expect(argon2.needsRehash).not.toHaveBeenCalled();
  });

  it('uses the same generic credentials error for an incorrect password', async () => {
    findFirst.mockResolvedValue(user);
    jest.mocked(argon2.verify).mockResolvedValue(false);

    await expect(
      service.login({
        email: 'person@example.com',
        password: 'valid-password-123',
      }),
    ).rejects.toThrow(
      new UnauthorizedException('Email o contraseña incorrectos'),
    );
    expect(argon2.needsRehash).not.toHaveBeenCalled();
  });

  it('does not perform password rehashing when the password is incorrect', async () => {
    findFirst.mockResolvedValue(user);
    jest.mocked(argon2.verify).mockResolvedValue(false);

    await expect(
      service.login({
        email: 'person@example.com',
        password: 'valid-password-123',
      }),
    ).rejects.toThrow(
      new UnauthorizedException('Email o contraseña incorrectos'),
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('maps a duplicate-email Prisma constraint to a controlled conflict', async () => {
    createUser.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.register({
        email: 'person@example.com',
        password: 'valid-password-123',
        firstName: 'Test',
        lastName: 'Person',
      }),
    ).rejects.toThrow(
      new ConflictException('Ya existe una cuenta con ese email'),
    );
  });

  it('rotates a refresh token atomically', async () => {
    const now = new Date();
    transaction.refreshToken.findUnique.mockResolvedValue({
      id: 'current-token-id',
      userId: user.id,
      familyId: '00000000-0000-4000-8000-000000000002',
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
      user,
    });
    transaction.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    transaction.refreshToken.update.mockResolvedValue({});

    const result = await service.refresh('raw-refresh-token');

    expect(transaction.refreshToken.updateMany).toHaveBeenCalledTimes(1);
    expect(transaction.refreshToken.create).toHaveBeenCalledTimes(1);
    expect(transaction.refreshToken.update).toHaveBeenCalledTimes(1);
    expect(result.refreshToken).not.toBe('raw-refresh-token');
    expect(result.user).not.toHaveProperty('passwordHash');
  });

  it('detects reuse of a revoked refresh token and invalidates the entire token family', async () => {
    const now = new Date();
    transaction.refreshToken.findUnique.mockResolvedValue({
      id: 'revoked-token-id',
      userId: user.id,
      familyId: '00000000-0000-4000-8000-000000000002',
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: new Date(now.getTime() - 30_000),
      replacedById: 'next-token-id',
      user,
    });
    transaction.refreshToken.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.refresh('reused-token')).rejects.toThrow(
      new UnauthorizedException('Refresh token inválido'),
    );

    const mockCalls = transaction.refreshToken.updateMany.mock.calls as Array<
      [
        {
          where: { familyId: string; revokedAt: null };
          data: { revokedAt: Date };
        },
      ]
    >;
    const updateCall = requireValue(mockCalls[0])[0];
    expect(updateCall.where).toEqual({
      familyId: '00000000-0000-4000-8000-000000000002',
      revokedAt: null,
    });
    expect(updateCall.data.revokedAt).toBeInstanceOf(Date);
    expect(transactionCommitted).toHaveBeenCalledTimes(1);
  });

  it('returns refresh_in_progress within the grace window without revoking the family', async () => {
    const now = new Date();
    transaction.refreshToken.findUnique.mockResolvedValue({
      id: 'recently-rotated-token',
      userId: user.id,
      familyId: '00000000-0000-4000-8000-000000000004',
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: new Date(now.getTime() - 1_000),
      replacedById: 'next-token-id',
      user,
    });

    let thrown: unknown;
    try {
      await service.refresh('recent-refresh-token');
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(UnauthorizedException);
    expect((thrown as UnauthorizedException).getResponse()).toMatchObject({
      code: 'refresh_in_progress',
    });
    expect(transaction.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(transactionCommitted).toHaveBeenCalledTimes(1);
  });

  it('treats a failed conditional rotation as reuse and commits family revocation', async () => {
    const now = new Date();
    transaction.refreshToken.findUnique
      .mockResolvedValueOnce({
        id: 'raced-token-id',
        userId: user.id,
        familyId: '00000000-0000-4000-8000-000000000003',
        expiresAt: new Date(now.getTime() + 60_000),
        revokedAt: null,
        user,
      })
      .mockResolvedValueOnce({
        id: 'raced-token-id',
        revokedAt: new Date(now.getTime() - 30_000),
        replacedById: 'next-token-id',
        familyId: '00000000-0000-4000-8000-000000000003',
      });
    transaction.refreshToken.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 2 });

    await expect(service.refresh('raced-refresh-token')).rejects.toThrow(
      new UnauthorizedException('Refresh token inválido'),
    );

    expect(transaction.refreshToken.updateMany).toHaveBeenCalledTimes(2);
    const calls = transaction.refreshToken.updateMany.mock.calls as Array<
      [
        {
          where: {
            id?: string;
            familyId?: string;
            revokedAt: null;
          };
          data: { revokedAt: Date };
        },
      ]
    >;
    expect(requireValue(calls[0])[0].where).toEqual({
      id: 'raced-token-id',
      revokedAt: null,
    });
    expect(requireValue(calls[1])[0].where).toEqual({
      familyId: '00000000-0000-4000-8000-000000000003',
      revokedAt: null,
    });
    expect(requireValue(calls[1])[0].data.revokedAt).toBeInstanceOf(Date);
    expect(transactionCommitted).toHaveBeenCalledTimes(1);
    expect(transaction.refreshToken.create).not.toHaveBeenCalled();
  });
  it('only recovers a CSRF family from a valid unrevoked refresh token', async () => {
    const familyId = '00000000-0000-4000-8000-000000000002';
    await expect(
      service.activeRefreshFamily(undefined),
    ).resolves.toBeUndefined();
    expect(transaction.refreshToken.findUnique).not.toHaveBeenCalled();
    transaction.refreshToken.findUnique.mockResolvedValueOnce({
      familyId,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60000),
    });
    await expect(service.activeRefreshFamily('refresh')).resolves.toBe(
      familyId,
    );
    transaction.refreshToken.findUnique.mockResolvedValueOnce({
      familyId,
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60000),
    });
    await expect(
      service.activeRefreshFamily('refresh'),
    ).resolves.toBeUndefined();
    transaction.refreshToken.findUnique.mockResolvedValueOnce({
      familyId,
      revokedAt: null,
      expiresAt: new Date(Date.now() - 1000),
    });
    await expect(
      service.activeRefreshFamily('refresh'),
    ).resolves.toBeUndefined();
  });
});
