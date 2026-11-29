import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import { validateEnvironment } from '../src/config/env.validation';
import { hashPassword } from '../src/security/password-hasher';

interface CartLineResponse {
  id: string;
  variantId: string;
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  available: boolean;
  stockIssue: string | null;
  maxQuantity: number;
}

interface CartResponse {
  items: CartLineResponse[];
  itemCount: number;
  subtotal: string;
  discount: string;
  shippingCost: string;
  total: string;
}

interface TestClient {
  csrfToken: string;
  cookies: Record<string, string>;
  ip: string;
}

type TestRequest = ReturnType<
  ReturnType<typeof request>['post'] | ReturnType<typeof request>['get']
>;

interface CookieResponse {
  headers: Record<string, unknown>;
}

type AssertedResponse<T> = Promise<T> & {
  expect(status: number): Promise<T>;
};

function assertedRequest<T extends { status: number }>(
  pending: Promise<T>,
): AssertedResponse<T> {
  return Object.assign(pending, {
    expect(expected: number): Promise<T> {
      return pending.then((response) => {
        expect(response.status).toBe(expected);
        return response;
      });
    },
  });
}

describe('Cart (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  let categoryId: string;
  let productId: string;
  let draftProductId: string;
  let variantId: string;
  let emptyVariantId: string;
  let draftVariantId: string;
  let userId: string;
  const cartTokens: string[] = [];
  let clientIpCounter = 0;
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const fixtureId = randomUUID();
  const prefix = `E2E-CART-${fixtureId.slice(0, 8)}`;
  const email = `${prefix.toLowerCase()}@example.test`;
  const password = 'CartE2E-Password-123!';

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error('Cart e2e tests require TEST_DATABASE_URL=minted_test');
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET ??=
      'cart-e2e-secret-with-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';
    process.env.GUEST_CART_CREATE_LIMIT = '3';
    process.env.GUEST_CART_CREATE_WINDOW_SECONDS = '60';
    process.env.CART_MAX_LINE_QUANTITY = '10';
    process.env.CART_TTL_DAYS = '30';

    const databaseUrl = new URL(testDbUrl);
    databaseUrl.searchParams.delete('schema');
    pgClient = new Client({ connectionString: databaseUrl.toString() });
    await pgClient.connect();

    categoryId = randomUUID();
    await pgClient.query(
      `INSERT INTO categories (id, name, slug, updated_at)
       VALUES ($1, $2, $3, now())`,
      [categoryId, `${prefix} category`, `${prefix.toLowerCase()}-category`],
    );

    productId = randomUUID();
    draftProductId = randomUUID();
    await pgClient.query(
      `INSERT INTO products
         (id, category_id, sku, name, slug, description, price, status, style, updated_at)
       VALUES
         ($1, $2, $3, $4, $5, 'Cart fixture', 45.00, 'ACTIVE', 'Casual', now()),
         ($6, $2, $7, $8, $9, 'Draft fixture', 20.00, 'DRAFT', 'Casual', now())`,
      [
        productId,
        categoryId,
        `${prefix}-SKU`,
        `${prefix} product`,
        `${prefix.toLowerCase()}-product`,
        draftProductId,
        `${prefix}-DRAFT`,
        `${prefix} draft`,
        `${prefix.toLowerCase()}-draft`,
      ],
    );

    variantId = randomUUID();
    emptyVariantId = randomUUID();
    draftVariantId = randomUUID();
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES
         ($1, $2, $3, 'M', 'Negro', '#000000', 5, now()),
         ($4, $2, $5, 'L', 'Blanco', '#FFFFFF', 0, now()),
         ($6, $7, $8, 'S', 'Rojo', '#FF0000', 3, now())`,
      [
        variantId,
        productId,
        `${prefix}-V-1`,
        emptyVariantId,
        `${prefix}-V-0`,
        draftVariantId,
        draftProductId,
        `${prefix}-V-DRAFT`,
      ],
    );

    userId = randomUUID();
    await pgClient.query(
      `INSERT INTO users
         (id, email, password_hash, first_name, last_name, role, updated_at)
       VALUES ($1, $2, $3, 'Cart', 'E2E', 'CUSTOMER', now())`,
      [userId, email, await hashPassword(password)],
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app, validateEnvironment(process.env));
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (pgClient) {
      const hashes = cartTokens.map((token) => sha256(token));
      if (hashes.length) {
        await pgClient.query(
          'DELETE FROM carts WHERE session_id = ANY($1::varchar[])',
          [hashes],
        );
      }
      await pgClient.query('DELETE FROM carts WHERE user_id = $1', [userId]);
      await pgClient.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [
        [productId, draftProductId],
      ]);
      await pgClient.query('DELETE FROM categories WHERE id = $1', [
        categoryId,
      ]);
      await pgClient.query('DELETE FROM users WHERE id = $1', [userId]);
      await pgClient.end();
    }
  });

  function sha256(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  function cookieHeader(client: TestClient): string {
    return Object.entries(client.cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  function captureCookies(client: TestClient, response: CookieResponse): void {
    const cookies = response.headers['set-cookie'];
    if (!Array.isArray(cookies)) {
      return;
    }
    for (const value of cookies) {
      if (typeof value !== 'string') {
        continue;
      }
      const [pair] = value.split(';');
      const separator = pair?.indexOf('=');
      if (!pair || separator === undefined || separator < 0) {
        continue;
      }
      const name = pair.slice(0, separator);
      const token = pair.slice(separator + 1);
      if (name === 'cart_session_id') {
        if (token) {
          client.cookies[name] = token;
          cartTokens.push(token);
        } else {
          delete client.cookies[name];
        }
      } else if (token) {
        client.cookies[name] = token;
      }
    }
  }

  async function newClient(): Promise<TestClient> {
    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/csrf')
      .expect(200);
    const token = (response.body as { csrfToken: string }).csrfToken;
    clientIpCounter += 1;
    return {
      csrfToken: token,
      cookies: { minted_csrf: token },
      ip: `198.51.100.${(clientIpCounter % 200) + 1}`,
    };
  }

  function withClient(
    client: TestClient,
    testRequest: TestRequest,
  ): TestRequest {
    return testRequest
      .set('Cookie', cookieHeader(client))
      .set('X-CSRF-Token', client.csrfToken)
      .set('X-Forwarded-For', client.ip);
  }

  function postItem(
    client: TestClient,
    body: { variantId: string; quantity: number },
    headers?: Record<string, string>,
  ) {
    let testRequest = withClient(
      client,
      request(app.getHttpServer()).post('/api/v1/cart/items'),
    );
    if (headers) {
      testRequest = testRequest.set(headers);
    }
    return assertedRequest(
      testRequest.send(body).then((response) => {
        captureCookies(client, response);
        return response;
      }),
    );
  }

  function patchItem(client: TestClient, itemId: string, quantity: number) {
    return assertedRequest(
      withClient(
        client,
        request(app.getHttpServer()).patch(`/api/v1/cart/items/${itemId}`),
      )
        .send({ quantity })
        .then((response) => {
          captureCookies(client, response);
          return response;
        }),
    );
  }

  function deleteItem(client: TestClient, itemId: string) {
    return assertedRequest(
      withClient(
        client,
        request(app.getHttpServer()).delete(`/api/v1/cart/items/${itemId}`),
      ).then((response) => {
        captureCookies(client, response);
        return response;
      }),
    );
  }

  function clearCart(client: TestClient) {
    return assertedRequest(
      withClient(
        client,
        request(app.getHttpServer()).delete('/api/v1/cart'),
      ).then((response) => {
        captureCookies(client, response);
        return response;
      }),
    );
  }

  async function cartOf(client: TestClient): Promise<CartResponse> {
    const response = await withClient(
      client,
      request(app.getHttpServer()).get('/api/v1/cart'),
    ).expect(200);
    return response.body as CartResponse;
  }

  it('creates a guest cart with a hashed cookie and private cache headers', async () => {
    const client = await newClient();
    const response = await postItem(client, { variantId, quantity: 2 }).expect(
      200,
    );

    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers.vary).toBe('Cookie');
    const sessionToken = client.cookies['cart_session_id'];
    expect(sessionToken).toBeDefined();

    const stored = await pgClient.query<{
      session_id: string;
      expires_at: Date;
    }>('SELECT session_id, expires_at FROM carts WHERE session_id = $1', [
      sha256(sessionToken!),
    ]);
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.session_id).toBe(sha256(sessionToken!));
    expect(stored.rows[0]?.session_id).not.toBe(sessionToken);
    expect(stored.rows[0]?.expires_at).not.toBeNull();

    const body = response.body as CartResponse;
    expect(body).toMatchObject({
      itemCount: 2,
      subtotal: '90.00',
      discount: '0.00',
      shippingCost: '9.99',
      total: '99.99',
    });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      variantId,
      productId,
      quantity: 2,
      unitPrice: '45.00',
      lineTotal: '90.00',
      available: true,
      stockIssue: null,
      maxQuantity: 5,
    });
    expect(await cartOf(client)).toMatchObject({ itemCount: 2 });
  });

  it('recalculates price, stock and shipping from the database on every read', async () => {
    const client = await newClient();
    await postItem(client, { variantId, quantity: 3 }).expect(200);
    expect(await cartOf(client)).toMatchObject({
      subtotal: '135.00',
      shippingCost: '0.00',
      total: '135.00',
      discount: '0.00',
    });

    await pgClient.query('UPDATE products SET price = 50.00 WHERE id = $1', [
      productId,
    ]);
    const repriced = await cartOf(client);
    expect(repriced.items[0]).toMatchObject({
      unitPrice: '50.00',
      lineTotal: '150.00',
    });
    expect(repriced).toMatchObject({ subtotal: '150.00', total: '150.00' });

    await pgClient.query(
      'UPDATE product_variants SET stock_quantity = 2 WHERE id = $1',
      [variantId],
    );
    const reduced = await cartOf(client);
    expect(reduced.items[0]).toMatchObject({
      available: false,
      stockIssue: 'INSUFFICIENT_STOCK',
      maxQuantity: 2,
      lineTotal: '150.00',
    });
    expect(reduced).toMatchObject({
      itemCount: 0,
      subtotal: '0.00',
      shippingCost: '0.00',
      total: '0.00',
    });

    await pgClient.query(
      'UPDATE product_variants SET stock_quantity = 5 WHERE id = $1',
      [variantId],
    );
    await pgClient.query('UPDATE products SET price = 45.00 WHERE id = $1', [
      productId,
    ]);

    const itemId = (await cartOf(client)).items[0]!.id;
    await patchItem(client, itemId, 4).expect(200);
    expect(await cartOf(client)).toMatchObject({ itemCount: 4 });

    await deleteItem(client, itemId).expect(200);
    expect(await cartOf(client)).toMatchObject({ items: [], itemCount: 0 });

    await postItem(client, { variantId, quantity: 1 }).expect(200);
    const cleared = await clearCart(client).expect(204);
    expect(cleared.headers['cache-control']).toBe('private, no-store');
    expect(await cartOf(client)).toMatchObject({ items: [], subtotal: '0.00' });
  });

  it('rejects quantities above physical stock and unavailable products', async () => {
    const client = await newClient();

    await postItem(client, { variantId, quantity: 6 }).expect(400);
    await postItem(client, { variantId: emptyVariantId, quantity: 1 }).expect(
      400,
    );
    await postItem(client, { variantId: draftVariantId, quantity: 1 }).expect(
      400,
    );
    await postItem(client, { variantId, quantity: 0 }).expect(400);
    await postItem(client, { variantId, quantity: 11 }).expect(400);

    await postItem(client, { variantId, quantity: 4 }).expect(200);
    await postItem(client, { variantId, quantity: 2 }).expect(400);
    const itemId = (await cartOf(client)).items[0]!.id;
    await patchItem(client, itemId, 6).expect(400);
    expect(await cartOf(client)).toMatchObject({ itemCount: 4 });
  });

  it('persists authenticated carts and merges a guest cart on login', async () => {
    const client = await newClient();
    await postItem(client, { variantId, quantity: 2 }).expect(200);
    const guestToken = client.cookies['cart_session_id']!;

    const login = await withClient(
      client,
      request(app.getHttpServer()).post('/api/v1/auth/login'),
    )
      .send({ email, password })
      .expect(200);
    captureCookies(client, login);
    const loginBody = login.body as { user: { id: string }; csrfToken: string };
    expect(loginBody.user.id).toBe(userId);
    client.csrfToken = loginBody.csrfToken;
    expect(client.cookies['cart_session_id']).toBeUndefined();

    expect(await cartOf(client)).toMatchObject({
      itemCount: 2,
      subtotal: '90.00',
    });
    const storedUserCart = await pgClient.query(
      'SELECT id FROM carts WHERE user_id = $1',
      [userId],
    );
    expect(storedUserCart.rows).toHaveLength(1);
    const guestCart = await pgClient.query(
      'SELECT id FROM carts WHERE session_id = $1',
      [sha256(guestToken)],
    );
    expect(guestCart.rows).toHaveLength(0);

    await postItem(client, { variantId, quantity: 1 }).expect(200);
    expect(await cartOf(client)).toMatchObject({ itemCount: 3 });
  });

  it('rate limits guest cart creation per forwarded IP', async () => {
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const client = await newClient();
      await postItem(
        client,
        { variantId, quantity: 1 },
        {
          'X-Forwarded-For': ip,
        },
      ).expect(200);
    }

    const client = await newClient();
    const rejected = await postItem(
      client,
      { variantId, quantity: 1 },
      { 'X-Forwarded-For': ip },
    ).expect(429);
    expect((rejected.body as { message: string }).message).toContain(
      'Demasiados carritos',
    );
  });
});
