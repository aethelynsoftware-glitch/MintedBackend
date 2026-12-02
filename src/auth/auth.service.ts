import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Prisma } from '../../generated/prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../database/prisma.service';
import { hashPassword } from '../security/password-hasher';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$p+3QHSaJzL4njxSsh8Hcnw$tju81i2s1uuZ6aY4F5OYNnG4ZxkIqKkg8ID83OebElQ';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isUniqueConstraintError(error: unknown): error is { code: 'P2002' } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'CUSTOMER' | 'ADMIN';
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  familyId: string;
  user: PublicUser;
}

type RefreshResult =
  | { kind: 'invalid' }
  | { kind: 'in_progress' }
  | {
      kind: 'success';
      user: PublicUser;
      refreshToken: string;
      familyId: string;
    };

@Injectable()
export class AuthService {
  private readonly refreshGraceMs =
    Number(process.env.REFRESH_TOKEN_GRACE_SECONDS ?? 10) * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthSession> {
    const email = dto.email.trim().toLowerCase();
    let user;

    try {
      user = await this.prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(dto.password),
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
        },
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Ya existe una cuenta con ese email');
      }
      throw error;
    }

    return this.createSession(this.toPublicUser(user));
  }

  async login(dto: LoginDto): Promise<AuthSession> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });
    const hash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await argon2.verify(hash, dto.password);

    if (!user || !passwordMatches) {
      throw new UnauthorizedException('Email o contraseña incorrectos');
    }

    if (
      argon2.needsRehash(user.passwordHash, {
        memoryCost: 19_456,
        timeCost: 2,
        parallelism: 1,
      })
    ) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(dto.password) },
      });
    }

    return this.createSession(this.toPublicUser(user));
  }

  async refresh(rawToken: string | undefined): Promise<AuthSession> {
    if (!rawToken) {
      throw new UnauthorizedException('Refresh token inválido');
    }

    const tokenHash = this.hashToken(rawToken);
    const now = new Date();
    const result = await this.prisma.$transaction<RefreshResult>(
      async (transaction) => {
        const current = await transaction.refreshToken.findUnique({
          where: { tokenHash },
          include: { user: true },
        });

        if (!current || current.expiresAt <= now) {
          return { kind: 'invalid' };
        }

        if (current.revokedAt) {
          if (
            current.replacedById &&
            this.wasRecentlyRotated(current.revokedAt, now)
          ) {
            return { kind: 'in_progress' };
          }

          await transaction.refreshToken.updateMany({
            where: {
              familyId: current.familyId,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
          return { kind: 'invalid' };
        }

        const revoked = await transaction.refreshToken.updateMany({
          where: {
            id: current.id,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        if (revoked.count !== 1) {
          const raced = await transaction.refreshToken.findUnique({
            where: { id: current.id },
            select: { revokedAt: true, replacedById: true, familyId: true },
          });
          if (
            raced?.revokedAt &&
            raced.replacedById &&
            this.wasRecentlyRotated(raced.revokedAt, now)
          ) {
            return { kind: 'in_progress' };
          }

          await transaction.refreshToken.updateMany({
            where: {
              familyId: current.familyId,
              revokedAt: null,
            },
            data: { revokedAt: now },
          });
          return { kind: 'invalid' };
        }

        const next = await this.createRefreshToken(
          transaction,
          current.userId,
          current.familyId,
          now,
        );
        await transaction.refreshToken.update({
          where: { id: current.id },
          data: { replacedById: next.id },
        });

        return {
          kind: 'success',
          user: this.toPublicUser(current.user),
          refreshToken: next.raw,
          familyId: current.familyId,
        };
      },
    );

    if (result.kind === 'in_progress') {
      throw new UnauthorizedException({
        statusCode: 401,
        code: 'refresh_in_progress',
        message: 'A refresh request is already in progress',
      });
    }

    if (result.kind !== 'success') {
      throw new UnauthorizedException('Refresh token inválido');
    }

    return {
      ...(await this.signAccessToken(result.user, result.familyId)),
      refreshToken: result.refreshToken,
      familyId: result.familyId,
      user: result.user,
    };
  }

  async activeRefreshFamily(
    rawToken: string | undefined,
  ): Promise<string | undefined> {
    if (!rawToken) return undefined;
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.hashToken(rawToken) },
      select: { familyId: true, revokedAt: true, expiresAt: true },
    });
    return token && !token.revokedAt && token.expiresAt > new Date()
      ? token.familyId
      : undefined;
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }

    const tokenHash = this.hashToken(rawToken);
    await this.prisma.$transaction(async (transaction) => {
      const token = await transaction.refreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true },
      });
      if (!token) {
        return;
      }

      await transaction.refreshToken.updateMany({
        where: {
          familyId: token.familyId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    });
  }

  async getCurrentUser(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
      },
    });
    if (!user) {
      throw new UnauthorizedException('Autenticación requerida');
    }
    return user;
  }

  private async createSession(user: PublicUser): Promise<AuthSession> {
    const now = new Date();
    const familyId = randomUUID();
    const refresh = await this.prisma.$transaction((transaction) =>
      this.createRefreshToken(transaction, user.id, familyId, now),
    );

    return {
      ...(await this.signAccessToken(user, familyId)),
      refreshToken: refresh.raw,
      familyId,
      user,
    };
  }

  private async signAccessToken(
    user: PublicUser,
    familyId: string,
  ): Promise<{ accessToken: string }> {
    return {
      accessToken: await this.jwtService.signAsync({
        userId: user.id,
        email: user.email,
        role: user.role,
        familyId,
      }),
    };
  }

  private async createRefreshToken(
    transaction: Prisma.TransactionClient,
    userId: string,
    familyId: string,
    now: Date,
  ): Promise<{ id: string; raw: string }> {
    const raw = randomBytes(32).toString('base64url');
    const row = await transaction.refreshToken.create({
      data: {
        userId,
        tokenHash: this.hashToken(raw),
        familyId,
        expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      },
      select: { id: true },
    });
    return { id: row.id, raw };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private wasRecentlyRotated(revokedAt: Date, now: Date): boolean {
    const ageMs = now.getTime() - revokedAt.getTime();
    return ageMs >= 0 && ageMs < this.refreshGraceMs;
  }

  private toPublicUser(user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    role: 'CUSTOMER' | 'ADMIN';
  }): PublicUser {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
    };
  }
}
