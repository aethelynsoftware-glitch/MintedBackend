import { requireValue, responseCookies } from './type-helpers';
import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Controller, Get, INestApplication, Post } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CsrfService } from '../src/auth/csrf.service';
import request from 'supertest';
import { App } from 'supertest/types';
import { Client } from 'pg';
import { createHash } from 'node:crypto';
import { UserRole } from '../generated/prisma/enums';
import { AppModule } from '../src/app.module';
import { AuthModule } from '../src/auth/auth.module';
import { Roles } from '../src/auth/auth.decorators';
import { configureApplication } from '../src/app.setup';
import { validateEnvironment } from '../src/config/env.validation';

@Controller('e2e/admin')
class E2eAdminController {
  @Get('access')
  @Roles(UserRole.ADMIN)
  getAccess(): { role: 'ADMIN' } {
    return { role: 'ADMIN' };
  }

  @Post('access')
  @Roles(UserRole.ADMIN)
  updateAccess(): { role: 'ADMIN' } {
    return { role: 'ADMIN' };
  }
}

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  role: string;
}

interface DbRefreshTokenRow {
  id: string;
  token_hash: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_id: string | null;
}

interface ApiResponse<T = unknown> {
  user?: T;
  csrfToken?: string;
  code?: string;
  message?: string;
  email?: string;
  role?: string;
}

describe('Auth Module (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  const testDbUrl = process.env.TEST_DATABASE_URL;

  const testUser = {
    email: 'real-db-customer@minted.local',
    password: 'ValidPassword123!',
    firstName: 'Real',
    lastName: 'Customer',
  };

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error(
        'Auth e2e tests require TEST_DATABASE_URL pointing to minted_test',
      );
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET =
      process.env.JWT_SECRET ||
      'c8f8b8943f9a72df5e08b34007823b7bbf781e9d1e57c6b4122d25081b2a95e4';
    process.env.CORS_ORIGIN =
      process.env.CORS_ORIGIN || 'http://localhost:5173';

    const pgUrl = new URL(testDbUrl);
    pgUrl.searchParams.delete('schema');
    pgClient = new Client({ connectionString: pgUrl.toString() });
    await pgClient.connect();

    await pgClient.query('DELETE FROM users WHERE email = $1', [
      testUser.email,
    ]);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule, AuthModule],
      controllers: [E2eAdminController],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApplication(app, validateEnvironment(process.env));
    await app.init();
  });

  afterAll(async () => {
    if (pgClient) {
      await pgClient.query('DELETE FROM users WHERE email = $1', [
        testUser.email,
      ]);
      await pgClient.end();
    }
    if (app) {
      await app.close();
    }
  });

  let csrfToken: string;
  let csrfCookie: string;
  let accessCookie: string;
  let refreshCookie: string;
  let registrationRefreshCookie: string;
  let registrationSessionCsrfCookie: string;
  let registrationSessionCsrfToken: string;
  let registrationFamilyId: string;
  let loginFamilyId: string;
  let loginSessionCsrfCookie: string;
  let loginSessionCsrfToken: string;

  it('obtains a valid signed CSRF token and cookie', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);

    expect(res.body).toHaveProperty('csrfToken');
    const body = res.body as ApiResponse;
    csrfToken = body.csrfToken!;
    const cookies = responseCookies(res.headers);
    csrfCookie = requireValue(cookies[0]).split(';')[0]!;
    expect(csrfCookie).toContain('minted_csrf=');
  });

  it('registers a new user in the real PostgreSQL database', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send(testUser)
      .expect(201);

    const registeredUser = (
      res.body as ApiResponse<{
        id: string;
        email: string;
        firstName: string;
        lastName: string;
        role: string;
      }>
    ).user;
    expect(registeredUser).toEqual({
      id: expect.any(String) as string,
      email: testUser.email,
      firstName: testUser.firstName,
      lastName: testUser.lastName,
      role: 'CUSTOMER',
    });

    const cookies = responseCookies(res.headers);
    accessCookie = cookies
      .find((c) => c.startsWith('minted_access='))!
      .split(';')[0]!;
    refreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0]!;
    expect(accessCookie).toBeDefined();
    expect(refreshCookie).toBeDefined();

    const dbUserRes = await pgClient.query<DbUserRow>(
      'SELECT id, email, password_hash, role FROM users WHERE email = $1',
      [testUser.email],
    );
    expect(dbUserRes.rowCount).toBe(1);
    expect(requireValue(dbUserRes.rows[0]).password_hash).toMatch(
      /^\$argon2id\$/,
    );

    const dbTokensRes = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at FROM refresh_tokens WHERE user_id = $1',
      [requireValue(dbUserRes.rows[0]).id],
    );
    expect(dbTokensRes.rowCount).toBe(1);
    const rawRefreshToken = refreshCookie.slice('minted_refresh='.length);
    expect(requireValue(dbTokensRes.rows[0]).token_hash).toBe(
      createHash('sha256').update(rawRefreshToken).digest('hex'),
    );
    expect(requireValue(dbTokensRes.rows[0]).revoked_at).toBeNull();
    registrationRefreshCookie = refreshCookie;
    registrationFamilyId = requireValue(dbTokensRes.rows[0]).family_id;
    expect(
      cookies.some(
        (cookie) =>
          cookie.startsWith('minted_refresh=') &&
          cookie.includes('Path=/api/v1/auth') &&
          !cookie.startsWith('minted_refresh=;'),
      ),
    ).toBe(true);
    expect(
      cookies.some(
        (cookie) =>
          cookie.startsWith('minted_refresh=;') &&
          cookie.includes('Path=/api/v1;'),
      ),
    ).toBe(true);
    const tokenClaims = app
      .get(JwtService)
      .decode<{ familyId: string }>(
        accessCookie.slice('minted_access='.length),
      );
    expect(tokenClaims.familyId).toBe(registrationFamilyId);
    const responseBody = res.body as ApiResponse;
    registrationSessionCsrfToken = responseBody.csrfToken!;
    registrationSessionCsrfCookie = cookies
      .find((cookie) => cookie.startsWith('minted_csrf='))!
      .split(';')[0]!;
  });

  it('rejects duplicate registration with 409 Conflict', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send(testUser)
      .expect(409);

    const body = res.body as ApiResponse;
    expect(body.message).toBe('Ya existe una cuenta con ese email');
  });

  it('authenticates with correct credentials and verifies Argon2id password', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: testUser.email, password: testUser.password })
      .expect(200);

    const body = res.body as ApiResponse<{ email: string }>;
    expect(body.user?.email).toBe(testUser.email);
    expect(body.user).not.toHaveProperty('passwordHash');
    loginSessionCsrfToken = (res.body as ApiResponse).csrfToken!;

    const cookies = responseCookies(res.headers);
    loginSessionCsrfCookie = cookies
      .find((c) => c.startsWith('minted_csrf='))!
      .split(';')[0]!;
    accessCookie = cookies
      .find((c) => c.startsWith('minted_access='))!
      .split(';')[0]!;
    refreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0]!;

    const rawRefreshToken = refreshCookie.slice('minted_refresh='.length);
    const loginToken = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE token_hash = $1',
      [createHash('sha256').update(rawRefreshToken).digest('hex')],
    );
    expect(loginToken.rowCount).toBe(1);
    loginFamilyId = requireValue(loginToken.rows[0]).family_id;
  });

  it('recovers a family-bound CSRF token using only the refresh cookie', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .set('Cookie', refreshCookie)
      .expect(200);
    const csrf = (result.body as ApiResponse).csrfToken!;
    const cookies = responseCookies(result.headers);
    expect(
      cookies.find((cookie) => cookie.startsWith('minted_csrf=')),
    ).toContain('Max-Age=604800');
    expect(app.get(CsrfService).isValid(csrf, csrf, loginFamilyId)).toBe(true);
    expect(result.headers['cache-control']).toBe('private, no-store');
    const csrfCookie = cookies
      .find((cookie) => cookie.startsWith('minted_csrf='))!
      .split(';')[0]!;
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.201')
      .set('Cookie', `${refreshCookie}; ${csrfCookie}`)
      .set('X-CSRF-Token', csrf)
      .send({ email: testUser.email, password: testUser.password })
      .expect(200);
  });

  it('rejects invalid password with generic 401', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: testUser.email, password: 'WrongPassword123!' })
      .expect(401);

    const body = res.body as ApiResponse;
    expect(body.message).toBe('Email o contraseña incorrectos');
  });

  it('fetches /me with real JWT access token', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', accessCookie)
      .expect(200);

    const body = res.body as ApiResponse;
    expect(body.email).toBe(testUser.email);
    expect(body.role).toBe('CUSTOMER');
    expect(body).not.toHaveProperty('passwordHash');
  });

  it('allows only one concurrent refresh and leaves the family active during grace', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: testUser.email, password: testUser.password })
      .expect(200);
    const concurrentCookies = responseCookies(loginResponse.headers);
    const concurrentRefreshCookie = concurrentCookies
      .find((cookie) => cookie.startsWith('minted_refresh='))!
      .split(';')[0]!;
    const concurrentCsrfCookie = concurrentCookies
      .find((cookie) => cookie.startsWith('minted_csrf='))!
      .split(';')[0]!;
    const concurrentCsrfToken = (loginResponse.body as ApiResponse).csrfToken!;

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${csrfCookie}; ${concurrentRefreshCookie}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(403);
    const rawToken = concurrentRefreshCookie.slice('minted_refresh='.length);
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const tokenResult = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash],
    );
    expect(tokenResult.rowCount).toBe(1);
    const concurrentFamilyId = requireValue(tokenResult.rows[0]).family_id;

    const responses = await Promise.all(
      [0, 1].map(() =>
        request(app.getHttpServer())
          .post('/api/v1/auth/refresh')
          .set('Cookie', `${concurrentCsrfCookie}; ${concurrentRefreshCookie}`)
          .set('X-CSRF-Token', concurrentCsrfToken)
          .ok(() => true),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 401,
    ]);
    const inProgressResponse = responses.find(
      (response) => response.status === 401,
    );
    expect((inProgressResponse?.body as ApiResponse).code).toBe(
      'refresh_in_progress',
    );

    const familyTokens = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1 ORDER BY created_at, id',
      [concurrentFamilyId],
    );
    expect(familyTokens.rowCount).toBeGreaterThanOrEqual(2);
    expect(
      familyTokens.rows.filter((token) => token.revoked_at === null),
    ).toHaveLength(1);
  });

  it('rotates refresh token and rejects reuse after revoking only its family', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${loginSessionCsrfCookie}; ${refreshCookie}`)
      .set('X-CSRF-Token', loginSessionCsrfToken)
      .expect(200);

    const cookies = responseCookies(res.headers);
    const nextRefreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0]!;
    expect(nextRefreshCookie).not.toBe(refreshCookie);

    // The rotated family must have exactly one active token before reuse.
    const activeBeforeReuse = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL',
      [loginFamilyId],
    );
    expect(activeBeforeReuse.rowCount).toBe(1);

    const previousRotatedCookie = refreshCookie;
    refreshCookie = nextRefreshCookie;
    const previousRawToken = previousRotatedCookie.slice(
      'minted_refresh='.length,
    );
    await pgClient.query(
      `UPDATE refresh_tokens SET revoked_at = now() - interval '11 seconds'
       WHERE token_hash = $1`,
      [createHash('sha256').update(previousRawToken).digest('hex')],
    );

    const reuseResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${loginSessionCsrfCookie}; ${previousRotatedCookie}`)
      .set('X-CSRF-Token', loginSessionCsrfToken)
      .ok(() => true);
    expect(reuseResponse.status).toBe(401);
    expect((reuseResponse.body as ApiResponse).code).not.toBe(
      'refresh_in_progress',
    );

    const reusedFamilyTokens = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1',
      [loginFamilyId],
    );
    expect(reusedFamilyTokens.rowCount).toBe(2);
    expect(
      reusedFamilyTokens.rows.every((token) => token.revoked_at !== null),
    ).toBe(true);

    const otherFamilyTokens = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1',
      [registrationFamilyId],
    );
    expect(otherFamilyTokens.rowCount).toBe(1);
    expect(requireValue(otherFamilyTokens.rows[0]).revoked_at).toBeNull();
  });

  it('logs out the presented token family without affecting other families', async () => {
    const unrelatedLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: testUser.email, password: testUser.password })
      .expect(200);
    const unrelatedCookies = responseCookies(unrelatedLogin.headers);
    const unrelatedRefreshCookie = unrelatedCookies
      .find((cookie) => cookie.startsWith('minted_refresh='))!
      .split(';')[0]!;
    const unrelatedRawToken = unrelatedRefreshCookie.slice(
      'minted_refresh='.length,
    );
    const unrelatedToken = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE token_hash = $1',
      [createHash('sha256').update(unrelatedRawToken).digest('hex')],
    );
    expect(unrelatedToken.rowCount).toBe(1);
    const unrelatedFamilyId = requireValue(unrelatedToken.rows[0]).family_id;

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', `${loginSessionCsrfCookie}; ${registrationRefreshCookie}`)
      .set('X-CSRF-Token', loginSessionCsrfToken)
      .expect(403);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set(
        'Cookie',
        `${registrationSessionCsrfCookie}; ${registrationRefreshCookie}`,
      )
      .set('X-CSRF-Token', registrationSessionCsrfToken)
      .expect(204);

    expect(response.headers['set-cookie']).toHaveLength(4);
    const loggedOutFamily = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1',
      [registrationFamilyId],
    );
    expect(loggedOutFamily.rowCount).toBeGreaterThan(0);
    expect(
      loggedOutFamily.rows.every((token) => token.revoked_at !== null),
    ).toBe(true);

    const unaffectedFamily = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1',
      [unrelatedFamilyId],
    );
    expect(unaffectedFamily.rowCount).toBe(1);
    expect(requireValue(unaffectedFamily.rows[0]).revoked_at).toBeNull();
  });

  it('enforces JWT authentication and the current database admin role', async () => {
    const url = '/api/v1/e2e/admin/access';
    await request(app.getHttpServer()).get(url).expect(401);
    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', accessCookie)
      .expect(403);

    const user = await pgClient.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [testUser.email],
    );
    expect(user.rowCount).toBe(1);

    const token = accessCookie.slice('minted_access='.length);
    const [header, payload, rawSignature] = token.split('.');
    const signature = requireValue(rawSignature);
    const tamperedToken = `${header}.${payload}.${signature[0] === 'a' ? 'b' : 'a'}${signature.slice(1)}`;
    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', `minted_access=${tamperedToken}`)
      .expect(401);

    const jwtService = app.get(JwtService);
    const expiredToken = await jwtService.signAsync(
      {
        userId: requireValue(user.rows[0]).id,
        email: testUser.email,
        role: 'ADMIN',
      },
      { expiresIn: '-1s' },
    );
    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', `minted_access=${expiredToken}`)
      .expect(401);

    const unsignedHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const unsignedPayload = Buffer.from(
      JSON.stringify({
        userId: requireValue(user.rows[0]).id,
        email: testUser.email,
        role: 'ADMIN',
        exp: Math.floor(Date.now() / 1000) + 60,
      }),
    ).toString('base64url');
    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', `minted_access=${unsignedHeader}.${unsignedPayload}.`)
      .expect(401);

    await pgClient.query('UPDATE users SET role = $1 WHERE id = $2', [
      'ADMIN',
      requireValue(user.rows[0]).id,
    ]);

    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', accessCookie)
      .expect(200)
      .expect({ role: 'ADMIN' });

    const adminPostUrl = `${url}`;
    await request(app.getHttpServer())
      .post(adminPostUrl)
      .set('Cookie', `${accessCookie}; ${registrationSessionCsrfCookie}`)
      .set('X-CSRF-Token', registrationSessionCsrfToken)
      .expect(403);
    await request(app.getHttpServer())
      .post(adminPostUrl)
      .set('Cookie', `${accessCookie}; ${loginSessionCsrfCookie}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(adminPostUrl)
      .set('Cookie', `${accessCookie}; ${loginSessionCsrfCookie}`)
      .set('X-CSRF-Token', loginSessionCsrfToken)
      .expect(201)
      .expect({ role: 'ADMIN' });

    await pgClient.query('UPDATE users SET role = $1 WHERE id = $2', [
      'CUSTOMER',
      requireValue(user.rows[0]).id,
    ]);
    await request(app.getHttpServer())
      .get(url)
      .set('Cookie', accessCookie)
      .expect(403);
  });
});
