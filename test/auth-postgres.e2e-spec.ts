import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { Client } from 'pg';
import { createHash } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import { validateEnvironment } from '../src/config/env.validation';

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
  message?: string;
  email?: string;
  role?: string;
}

describe('Auth Module (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  const testDbUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://minted:minted_dev_only@127.0.0.1:55432/minted_test?schema=public';

  const testUser = {
    email: 'real-db-customer@minted.local',
    password: 'ValidPassword123!',
    firstName: 'Real',
    lastName: 'Customer',
  };

  beforeAll(async () => {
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
      imports: [AppModule],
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
  let registrationFamilyId: string;
  let loginFamilyId: string;

  it('obtains a valid signed CSRF token and cookie', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);

    expect(res.body).toHaveProperty('csrfToken');
    const body = res.body as ApiResponse;
    csrfToken = body.csrfToken!;
    const cookies = res.headers['set-cookie'] as string[];
    csrfCookie = cookies[0].split(';')[0];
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

    const cookies = res.headers['set-cookie'] as string[];
    accessCookie = cookies
      .find((c) => c.startsWith('minted_access='))!
      .split(';')[0];
    refreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0];
    expect(accessCookie).toBeDefined();
    expect(refreshCookie).toBeDefined();

    const dbUserRes = await pgClient.query<DbUserRow>(
      'SELECT id, email, password_hash, role FROM users WHERE email = $1',
      [testUser.email],
    );
    expect(dbUserRes.rowCount).toBe(1);
    expect(dbUserRes.rows[0].password_hash).toMatch(/^\$argon2id\$/);

    const dbTokensRes = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at FROM refresh_tokens WHERE user_id = $1',
      [dbUserRes.rows[0].id],
    );
    expect(dbTokensRes.rowCount).toBe(1);
    const rawRefreshToken = refreshCookie.slice('minted_refresh='.length);
    expect(dbTokensRes.rows[0].token_hash).toBe(
      createHash('sha256').update(rawRefreshToken).digest('hex'),
    );
    expect(dbTokensRes.rows[0].revoked_at).toBeNull();
    registrationRefreshCookie = refreshCookie;
    registrationFamilyId = dbTokensRes.rows[0].family_id;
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

    const cookies = res.headers['set-cookie'] as string[];
    accessCookie = cookies
      .find((c) => c.startsWith('minted_access='))!
      .split(';')[0];
    refreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0];

    const rawRefreshToken = refreshCookie.slice('minted_refresh='.length);
    const loginToken = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE token_hash = $1',
      [createHash('sha256').update(rawRefreshToken).digest('hex')],
    );
    expect(loginToken.rowCount).toBe(1);
    loginFamilyId = loginToken.rows[0].family_id;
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

  it('allows only one concurrent refresh and invalidates the raced family', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Cookie', csrfCookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: testUser.email, password: testUser.password })
      .expect(200);
    const concurrentRefreshCookie = (
      loginResponse.headers['set-cookie'] as string[]
    )
      .find((cookie) => cookie.startsWith('minted_refresh='))!
      .split(';')[0];
    const rawToken = concurrentRefreshCookie.slice('minted_refresh='.length);
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const tokenResult = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash],
    );
    expect(tokenResult.rowCount).toBe(1);
    const concurrentFamilyId = tokenResult.rows[0].family_id;

    const responses = await Promise.all(
      [0, 1].map(() =>
        request(app.getHttpServer())
          .post('/api/v1/auth/refresh')
          .set('Cookie', `${csrfCookie}; ${concurrentRefreshCookie}`)
          .set('X-CSRF-Token', csrfToken)
          .ok(() => true),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 401,
    ]);

    const familyTokens = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id, token_hash, family_id, expires_at, revoked_at, replaced_by_id FROM refresh_tokens WHERE family_id = $1 ORDER BY created_at, id',
      [concurrentFamilyId],
    );
    expect(familyTokens.rowCount).toBeGreaterThanOrEqual(2);
    expect(familyTokens.rows.every((token) => token.revoked_at !== null)).toBe(
      true,
    );
  });

  it('rotates refresh token and rejects reuse after revoking only its family', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${csrfCookie}; ${refreshCookie}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    const cookies = res.headers['set-cookie'] as string[];
    const nextRefreshCookie = cookies
      .find((c) => c.startsWith('minted_refresh='))!
      .split(';')[0];
    expect(nextRefreshCookie).not.toBe(refreshCookie);

    // The rotated family must have exactly one active token before reuse.
    const activeBeforeReuse = await pgClient.query<DbRefreshTokenRow>(
      'SELECT id FROM refresh_tokens WHERE family_id = $1 AND revoked_at IS NULL',
      [loginFamilyId],
    );
    expect(activeBeforeReuse.rowCount).toBe(1);

    const previousRotatedCookie = refreshCookie;
    refreshCookie = nextRefreshCookie;

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${csrfCookie}; ${previousRotatedCookie}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(401);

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
    expect(otherFamilyTokens.rows[0].revoked_at).toBeNull();
  });

  it('logs out the presented token family without affecting other families', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', `${csrfCookie}; ${registrationRefreshCookie}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(204);

    expect(response.headers['set-cookie']).toHaveLength(3);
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
      [loginFamilyId],
    );
    expect(unaffectedFamily.rowCount).toBe(2);
    expect(
      unaffectedFamily.rows.every((token) => token.revoked_at !== null),
    ).toBe(true);
  });
});
