import { requireValue, responseCookies } from './type-helpers';
import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from './../src/app.module';
import { configureApplication } from './../src/app.setup';
import { validateEnvironment } from './../src/config/env.validation';
import { PrismaService } from './../src/database/prisma.service';
import { AuthService } from './../src/auth/auth.service';

process.env.NODE_ENV = 'test';
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (
  !testDatabaseUrl ||
  new URL(testDatabaseUrl).pathname.slice(1) !== 'minted_test'
) {
  throw new Error(
    'E2E tests require TEST_DATABASE_URL pointing to minted_test',
  );
}
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_SECRET ??=
  'e2e-secret-for-testing-that-is-at-least-thirty-two-characters';
process.env.CORS_ORIGIN ??= 'http://localhost:5173';

jest.mock('../generated/prisma/client', () => ({
  PrismaClient: class MockPrismaClient {},
}));

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const queryRaw = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
  const session = {
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token',
    familyId: '00000000-0000-4000-8000-000000000099',
    user: {
      id: '00000000-0000-4000-8000-000000000001',
      email: 'person@example.com',
      firstName: 'Test',
      lastName: 'Person',
      role: 'CUSTOMER' as const,
    },
  };
  const authService = {
    register: jest.fn().mockResolvedValue(session),
    login: jest.fn().mockResolvedValue(session),
    refresh: jest.fn().mockResolvedValue(session),
    logout: jest.fn().mockResolvedValue(undefined),
    getCurrentUser: jest.fn().mockResolvedValue(session.user),
    activeRefreshFamily: jest.fn().mockResolvedValue(undefined),
  };

  function getCsrfToken(body: unknown): string {
    if (
      typeof body !== 'object' ||
      body === null ||
      !('csrfToken' in body) ||
      typeof body.csrfToken !== 'string'
    ) {
      throw new Error('Expected response to contain a CSRF token');
    }
    return body.csrfToken;
  }

  function getResponseUser(body: unknown): unknown {
    if (typeof body !== 'object' || body === null || !('user' in body)) {
      throw new Error('Expected response to contain a user');
    }
    return body.user;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $queryRaw: queryRaw,
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: session.user.id,
            email: session.user.email,
            role: session.user.role,
          }),
        },
        refreshToken: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ familyId: session.familyId }),
        },
      })
      .overrideProvider(AuthService)
      .useValue(authService)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApplication(app, validateEnvironment(process.env));
    await app.init();
  });

  it('checks PostgreSQL before reporting a healthy API', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
    expect(queryRaw).toHaveBeenCalledWith(['SELECT 1']);
  });

  it('reports an unavailable API when PostgreSQL fails', async () => {
    queryRaw.mockRejectedValueOnce(new Error('Database unavailable'));
    await request(app.getHttpServer())
      .get('/health')
      .expect(503)
      .expect({ status: 'unavailable' });
  });

  it('/api/v1 (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/v1')
      .expect(200)
      .expect('Hello World!');
  });

  it('sets protected session cookies after registration', async () => {
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const csrfCookie = requireValue(responseCookies(csrf.headers)[0]).split(
      ';',
    )[0]!;
    const csrfToken = getCsrfToken(csrf.body as unknown);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        email: 'person@example.com',
        password: 'valid-password-123',
        firstName: 'Test',
        lastName: 'Person',
      })
      .expect(201);

    expect(getResponseUser(response.body as unknown)).toEqual(session.user);
    const cookies = responseCookies(response.headers);
    expect(cookies).toHaveLength(4);
    expect(
      cookies.find((cookie) => cookie.startsWith('minted_csrf=')),
    ).toContain('Max-Age=604800');
    expect(
      cookies.some(
        (cookie) =>
          cookie.startsWith('minted_refresh=test-refresh-token;') &&
          cookie.includes('Path=/api/v1/auth'),
      ),
    ).toBe(true);
    expect(
      cookies.some(
        (cookie) =>
          cookie.startsWith('minted_refresh=;') &&
          cookie.includes('Path=/api/v1;'),
      ),
    ).toBe(true);
    for (const cookie of cookies.filter(
      (value) => !value.startsWith('minted_csrf='),
    )) {
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/api/v1');
    }
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
    expect(JSON.stringify(response.body)).not.toContain('test-access-token');
    expect(getCsrfToken(response.body as unknown).length).toBeGreaterThan(0);
  });

  it('logs in and returns a user without exposing session tokens', async () => {
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const csrfCookie = requireValue(responseCookies(csrf.headers)[0]).split(
      ';',
    )[0]!;
    const csrfToken = getCsrfToken(csrf.body as unknown);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: 'person@example.com', password: 'valid-password-123' })
      .expect(200);

    expect(getResponseUser(response.body as unknown)).toEqual(session.user);
    expect(getCsrfToken(response.body as unknown).length).toBeGreaterThan(0);
    expect(JSON.stringify(response.body)).not.toContain('test-access-token');
    expect(authService.login).toHaveBeenCalledWith({
      email: 'person@example.com',
      password: 'valid-password-123',
    });
  });

  it('returns a generic unauthorized response for invalid login credentials', async () => {
    authService.login.mockRejectedValueOnce(
      new UnauthorizedException('Email o contraseña incorrectos'),
    );
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const csrfCookie = requireValue(responseCookies(csrf.headers)[0]).split(
      ';',
    )[0]!;
    const csrfToken = getCsrfToken(csrf.body as unknown);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: 'unknown@example.com', password: 'valid-password-123' })
      .expect(401)
      .expect({
        statusCode: 401,
        message: 'Email o contraseña incorrectos',
        error: 'Unauthorized',
      });
  });

  it('rejects state-changing requests without a valid CSRF token', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'person@example.com', password: 'valid-password-123' })
      .expect(403);

    expect(authService.login).not.toHaveBeenCalled();
  });

  it('keeps registration explicitly protected by pre-authentication CSRF', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'person@example.com',
        password: 'valid-password-123',
        firstName: 'Test',
        lastName: 'Person',
      })
      .expect(403);

    expect(authService.register).not.toHaveBeenCalled();
  });

  it('rotates the refresh cookie through the refresh endpoint', async () => {
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(
        'Cookie',
        requireValue(responseCookies(csrf.headers)[0]).split(';')[0]!,
      )
      .set('X-CSRF-Token', getCsrfToken(csrf.body as unknown))
      .send({ email: 'person@example.com', password: 'valid-password-123' })
      .expect(200);
    const loginCookies = responseCookies(login.headers);
    const csrfCookie = loginCookies
      .find((cookie) => cookie.startsWith('minted_csrf='))!
      .split(';')[0]!;
    const csrfToken = getCsrfToken(login.body as unknown);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${csrfCookie}; minted_refresh=old-refresh-token`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    expect(authService.refresh).toHaveBeenCalledWith('old-refresh-token');
    expect(getResponseUser(response.body as unknown)).toEqual(session.user);
    expect(getCsrfToken(response.body as unknown).length).toBeGreaterThan(0);
    expect(response.headers['set-cookie']).toHaveLength(4);
  });

  it('revokes refresh on logout and clears session cookies', async () => {
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(
        'Cookie',
        requireValue(responseCookies(csrf.headers)[0]).split(';')[0]!,
      )
      .set('X-CSRF-Token', getCsrfToken(csrf.body as unknown))
      .send({ email: 'person@example.com', password: 'valid-password-123' })
      .expect(200);
    const loginCookies = responseCookies(login.headers);
    const csrfCookie = loginCookies
      .find((cookie) => cookie.startsWith('minted_csrf='))!
      .split(';')[0]!;
    const csrfToken = getCsrfToken(login.body as unknown);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', `${csrfCookie}; minted_refresh=old-refresh-token`)
      .set('X-CSRF-Token', csrfToken)
      .expect(204);

    expect(authService.logout).toHaveBeenCalledWith('old-refresh-token');
    const clearedCookies = responseCookies(response.headers);
    expect(clearedCookies).toHaveLength(4);
    expect(clearedCookies.join(';')).toContain(
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    );
  });

  it('returns the authenticated user from /me without private fields', async () => {
    const jwtService = app.get(JwtService);
    const token = await jwtService.signAsync({
      userId: session.user.id,
      email: session.user.email,
      role: session.user.role,
      familyId: session.familyId,
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `minted_access=${token}`)
      .expect(200);

    expect(response.body).toEqual(session.user);
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
  });

  it('applies the login rate limit', async () => {
    const csrf = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const csrfCookie = requireValue(responseCookies(csrf.headers)[0]).split(
      ';',
    )[0]!;
    const csrfToken = getCsrfToken(csrf.body as unknown);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Cookie', csrfCookie)
        .set('X-CSRF-Token', csrfToken)
        .send({ email: 'person@example.com', password: 'valid-password-123' })
        .expect(200);
    }

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: 'person@example.com', password: 'valid-password-123' })
      .expect(429);
  });

  afterEach(async () => {
    await app.close();
  });
});
