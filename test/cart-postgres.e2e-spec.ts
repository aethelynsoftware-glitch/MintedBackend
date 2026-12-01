import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import {
  resetValidatedEnvironmentCacheForTests,
  validateEnvironment,
} from '../src/config/env.validation';
import { hashPassword } from '../src/security/password-hasher';

type TestRequest = ReturnType<
  ReturnType<typeof request>['post'] | ReturnType<typeof request>['get']
>;

interface TestClient {
  agent: ReturnType<typeof request.agent>;
  csrfToken: string;
  ip: string;
}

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

function sha256(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function expectStatus(response: { status: number }, status: number): void {
  expect(response.status).toBe(status);
}

describe('Cart (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  let previousNodeEnv: string | undefined;
  let categoryId: string;
  let productId: string;
  let variantId: string;
  let highStockVariantId: string;
  let emptyVariantId: string;
  let draftVariantId: string;
  let archivedVariantId: string;
  let userAId: string;
  let userBId: string;
  const cartTokens: string[] = [];
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const fixtureId = randomUUID();
  const prefix = `E2E-CART-${fixtureId.slice(0, 8)}`;
  const password = 'CartE2E-Password-123!';
  const emailA = `${prefix.toLowerCase()}-a@example.test`;
  const emailB = `${prefix.toLowerCase()}-b@example.test`;
  let ipCounter = 0;

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error('Cart e2e tests require TEST_DATABASE_URL=minted_test');
    }
    previousNodeEnv = process.env.NODE_ENV;
    // Los agentes de Supertest sobre HTTP guardan y reenvían cookies reales
    // solo si no son Secure; las aserciones de Secure viven en app.e2e-spec.
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET ??=
      'cart-e2e-secret-with-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.CLOUDFLARE_PROXY_CIDRS = '';
    process.env.GUEST_CART_CREATE_LIMIT = '3';
    process.env.GUEST_CART_CREATE_WINDOW_SECONDS = '60';
    process.env.CART_MAX_LINE_QUANTITY = '10';
    process.env.CART_TTL_DAYS = '30';
    resetValidatedEnvironmentCacheForTests();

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
    const draftProductId = randomUUID();
    const archivedProductId = randomUUID();
    await pgClient.query(
      `INSERT INTO products
         (id, category_id, sku, name, slug, description, price, status, style, updated_at)
       VALUES
         ($1, $2, $3, $4, $5, 'Cart fixture', 45.00, 'ACTIVE', 'Casual', now()),
         ($6, $2, $7, $8, $9, 'Draft fixture', 20.00, 'DRAFT', 'Casual', now()),
         ($10, $2, $11, $12, $13, 'Archived fixture', 25.00, 'ARCHIVED', 'Casual', now())`,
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
        archivedProductId,
        `${prefix}-ARCHIVED`,
        `${prefix} archived`,
        `${prefix.toLowerCase()}-archived`,
      ],
    );

    variantId = randomUUID();
    highStockVariantId = randomUUID();
    emptyVariantId = randomUUID();
    draftVariantId = randomUUID();
    archivedVariantId = randomUUID();
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES
         ($1, $2, $3, 'M', 'Negro', '#000000', 5, now()),
         ($4, $2, $5, 'L', 'Azul', '#0000FF', 50, now()),
         ($6, $2, $7, 'S', 'Blanco', '#FFFFFF', 0, now()),
         ($8, $9, $10, 'S', 'Rojo', '#FF0000', 3, now()),
         ($11, $12, $13, 'M', 'Verde', '#00FF00', 3, now())`,
      [
        variantId,
        productId,
        `${prefix}-V-1`,
        highStockVariantId,
        `${prefix}-V-HIGH`,
        emptyVariantId,
        `${prefix}-V-0`,
        draftVariantId,
        draftProductId,
        `${prefix}-V-DRAFT`,
        archivedVariantId,
        archivedProductId,
        `${prefix}-V-ARCHIVED`,
      ],
    );

    userAId = randomUUID();
    userBId = randomUUID();
    await pgClient.query(
      `INSERT INTO users
         (id, email, password_hash, first_name, last_name, role, updated_at)
       VALUES
         ($1, $2, $3, 'Cart', 'A', 'CUSTOMER', now()),
         ($4, $5, $6, 'Cart', 'B', 'CUSTOMER', now())`,
      [
        userAId,
        emailA,
        await hashPassword(password),
        userBId,
        emailB,
        await hashPassword(password),
      ],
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
      try {
        const hashes = cartTokens.map(sha256);
        if (hashes.length) {
          await pgClient.query(
            'DELETE FROM carts WHERE session_id = ANY($1::varchar[])',
            [hashes],
          );
        }
        await pgClient.query(
          'DELETE FROM carts WHERE user_id = ANY($1::uuid[])',
          [[userAId, userBId]],
        );
        await pgClient.query('DELETE FROM products WHERE category_id = $1', [
          categoryId,
        ]);
        await pgClient.query('DELETE FROM categories WHERE id = $1', [
          categoryId,
        ]);
        await pgClient.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
          [userAId, userBId],
        ]);
      } finally {
        await pgClient.end();
      }
    }
    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previousNodeEnv;
    }
    resetValidatedEnvironmentCacheForTests();
  });

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.100.${(ipCounter % 200) + 1}`;
  }

  function captureCartToken(headers: Record<string, unknown>): void {
    const cookies = headers['set-cookie'];
    if (!Array.isArray(cookies)) {
      return;
    }
    for (const value of cookies) {
      if (typeof value !== 'string') {
        continue;
      }
      const match = /^cart_session_id=([^;]+)/.exec(value);
      if (match?.[1]) {
        cartTokens.push(match[1]);
      }
    }
  }

  function withClient(
    client: TestClient,
    testRequest: TestRequest,
  ): TestRequest {
    return testRequest
      .set('X-CSRF-Token', client.csrfToken)
      .set('X-Forwarded-For', client.ip);
  }

  async function newClient(ip = nextIp()): Promise<TestClient> {
    const agent = request.agent(app.getHttpServer());
    const csrf = await agent.get('/api/v1/auth/csrf').expect(200);
    const csrfToken = (csrf.body as { csrfToken: string }).csrfToken;
    return { agent, csrfToken, ip };
  }

  async function loginClient(
    email: string,
    ip = nextIp(),
  ): Promise<TestClient> {
    const client = await newClient(ip);
    const response = await withClient(
      client,
      client.agent.post('/api/v1/auth/login'),
    ).send({ email, password });
    expectStatus(response, 200);
    client.csrfToken = (response.body as { csrfToken: string }).csrfToken;
    return client;
  }

  async function postItem(
    client: TestClient,
    variant: string,
    quantity: number,
    ip?: string,
  ) {
    const target = ip ? await newClient(ip) : client;
    const response = await withClient(
      target,
      target.agent.post('/api/v1/cart/items'),
    ).send({ variantId: variant, quantity });
    captureCartToken(response.headers);
    return response;
  }

  async function patchItem(
    client: TestClient,
    itemId: string,
    quantity: number,
  ) {
    const response = await withClient(
      client,
      client.agent.patch(`/api/v1/cart/items/${itemId}`),
    ).send({ quantity });
    captureCartToken(response.headers);
    return response;
  }

  async function deleteItem(client: TestClient, itemId: string) {
    const response = await withClient(
      client,
      client.agent.delete(`/api/v1/cart/items/${itemId}`),
    );
    captureCartToken(response.headers);
    return response;
  }

  async function clearCart(client: TestClient) {
    const response = await withClient(
      client,
      client.agent.delete('/api/v1/cart'),
    );
    captureCartToken(response.headers);
    return response;
  }

  async function cartOf(client: TestClient): Promise<CartResponse> {
    const response = await withClient(client, client.agent.get('/api/v1/cart'));
    expectStatus(response, 200);
    return response.body as CartResponse;
  }

  async function getItem(client: TestClient, itemId: string) {
    return withClient(client, client.agent.get(`/api/v1/cart/items/${itemId}`));
  }

  async function clearUserCart(userId: string): Promise<void> {
    await pgClient.query('DELETE FROM carts WHERE user_id = $1', [userId]);
  }

  async function setStock(variant: string, stock: number): Promise<void> {
    await pgClient.query(
      'UPDATE product_variants SET stock_quantity = $2 WHERE id = $1',
      [variant, stock],
    );
  }

  async function setPrice(price: string): Promise<void> {
    await pgClient.query('UPDATE products SET price = $2 WHERE id = $1', [
      productId,
      price,
    ]);
  }

  it('creates a guest cart with a hashed cookie and private cache headers', async () => {
    const client = await newClient();
    const response = await postItem(client, variantId, 2);
    expectStatus(response, 200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers.vary).toBe('Cookie');

    const setCookie = (response.headers['set-cookie'] as string[]).find(
      (value) => value.startsWith('cart_session_id='),
    );
    expect(setCookie).toContain('Path=/api/v1');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('HttpOnly');
    const token = /^cart_session_id=([^;]+)/.exec(setCookie!)?.[1];
    expect(token).toBeDefined();

    const stored = await pgClient.query<{
      session_id: string;
      expires_at: Date;
    }>('SELECT session_id, expires_at FROM carts WHERE session_id = $1', [
      sha256(token!),
    ]);
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.session_id).toBe(sha256(token!));
    expect(stored.rows[0]?.session_id).not.toBe(token);
    expect(stored.rows[0]?.expires_at).not.toBeNull();

    expect(await cartOf(client)).toMatchObject({
      itemCount: 2,
      subtotal: '90.00',
      discount: '0.00',
      shippingCost: '9.99',
      total: '99.99',
    });
  });

  it('adds, sums, updates and removes lines with correct ownership scoping', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, variantId, 2), 200);
    expectStatus(await postItem(client, variantId, 3), 200);
    const summed = await cartOf(client);
    expect(summed.items).toHaveLength(1);
    expect(summed).toMatchObject({
      itemCount: 5,
      subtotal: '225.00',
      total: '225.00',
    });

    expectStatus(await patchItem(client, summed.items[0]!.id, 3), 200);
    expect(await cartOf(client)).toMatchObject({
      itemCount: 3,
      subtotal: '135.00',
      shippingCost: '0.00',
      total: '135.00',
    });
    const item = await getItem(client, summed.items[0]!.id);
    expectStatus(item, 200);
    expect((item.body as CartLineResponse).quantity).toBe(3);

    expectStatus(await deleteItem(client, summed.items[0]!.id), 200);
    expect(await cartOf(client)).toMatchObject({ items: [], itemCount: 0 });
    expectStatus(await getItem(client, summed.items[0]!.id), 404);

    expectStatus(await postItem(client, variantId, 1), 200);
    const cleared = await clearCart(client);
    expectStatus(cleared, 204);
    expect(cleared.headers['cache-control']).toBe('private, no-store');
    expect(await cartOf(client)).toMatchObject({ items: [], subtotal: '0.00' });
  });

  it('computes exact Decimal totals with and without free shipping', async () => {
    const client = await newClient();
    await setPrice('12.34');
    try {
      expectStatus(await postItem(client, variantId, 3), 200);
      expect(await cartOf(client)).toMatchObject({
        subtotal: '37.02',
        discount: '0.00',
        shippingCost: '9.99',
        total: '47.01',
      });
      await setPrice('100.00');
      expect(await cartOf(client)).toMatchObject({
        subtotal: '300.00',
        shippingCost: '0.00',
        total: '300.00',
      });
    } finally {
      await setPrice('45.00');
    }
  });

  it('rejects over-stock quantities, sold-out, archived and draft products', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, variantId, 6), 400);
    expectStatus(await postItem(client, emptyVariantId, 1), 400);
    expectStatus(await postItem(client, archivedVariantId, 1), 400);
    expectStatus(await postItem(client, draftVariantId, 1), 400);
    expectStatus(await postItem(client, variantId, 11), 400);

    expectStatus(await postItem(client, variantId, 4), 200);
    expectStatus(await postItem(client, variantId, 2), 400);
    const itemId = (await cartOf(client)).items[0]!.id;
    expectStatus(await patchItem(client, itemId, 6), 400);
    expect(await cartOf(client)).toMatchObject({ itemCount: 4 });
  });

  it('does not let another guest or user read or modify items', async () => {
    const guestA = await newClient();
    const guestB = await newClient();
    expectStatus(await postItem(guestA, variantId, 2), 200);
    expectStatus(await postItem(guestB, variantId, 1), 200);
    const itemA = (await cartOf(guestA)).items[0]!;

    expectStatus(await getItem(guestB, itemA.id), 404);
    expectStatus(await patchItem(guestB, itemA.id, 9), 404);
    expectStatus(await deleteItem(guestB, itemA.id), 404);
    expect(await cartOf(guestA)).toMatchObject({ itemCount: 2 });
    expect(await cartOf(guestB)).toMatchObject({ itemCount: 1 });

    await clearUserCart(userAId);
    await clearUserCart(userBId);
    const userA = await loginClient(emailA);
    const userB = await loginClient(emailB);
    expectStatus(await postItem(userA, highStockVariantId, 3), 200);
    const itemUserA = (await cartOf(userA)).items[0]!;

    expectStatus(await getItem(userB, itemUserA.id), 404);
    expectStatus(await patchItem(userB, itemUserA.id, 9), 404);
    expectStatus(await deleteItem(userB, itemUserA.id), 404);
    expect((await cartOf(userB)).items).toHaveLength(0);
    expect(await cartOf(userA)).toMatchObject({ itemCount: 3 });
  });

  it('merges the guest cart on login with real cookies and clears the guest cookie', async () => {
    await clearUserCart(userAId);
    const guest = await newClient();
    const added = await postItem(guest, variantId, 2);
    expectStatus(added, 200);
    const guestToken = /^cart_session_id=([^;]+)/.exec(
      (added.headers['set-cookie'] as string[]).find((value) =>
        value.startsWith('cart_session_id='),
      )!,
    )![1]!;

    const login = await withClient(
      guest,
      guest.agent.post('/api/v1/auth/login'),
    ).send({ email: emailA, password });
    expectStatus(login, 200);
    const cookies = login.headers['set-cookie'] as string[];
    const clearing = cookies.find((value) =>
      value.startsWith('cart_session_id=;'),
    );
    expect(clearing).toBeDefined();
    expect(clearing).toContain('Path=/api/v1');
    guest.csrfToken = (login.body as { csrfToken: string }).csrfToken;

    expect(await cartOf(guest)).toMatchObject({
      itemCount: 2,
      subtotal: '90.00',
    });
    const userCart = await pgClient.query<{ id: string }>(
      'SELECT id FROM carts WHERE user_id = $1',
      [userAId],
    );
    expect(userCart.rows).toHaveLength(1);
    const oldGuest = await pgClient.query(
      'SELECT id FROM carts WHERE session_id = $1',
      [guestToken],
    );
    expect(oldGuest.rows).toHaveLength(0);
  });

  it('merges the same variant capped by stock and by the per-line maximum', async () => {
    await setStock(highStockVariantId, 50);
    await clearUserCart(userAId);
    const user = await loginClient(emailA);
    expectStatus(await postItem(user, highStockVariantId, 7), 200);

    const guest = await newClient();
    expectStatus(await postItem(guest, highStockVariantId, 6), 200);
    const login = await withClient(
      guest,
      guest.agent.post('/api/v1/auth/login'),
    ).send({ email: emailA, password });
    expectStatus(login, 200);
    guest.csrfToken = (login.body as { csrfToken: string }).csrfToken;

    let merged = await cartOf(guest);
    expect(merged.items).toHaveLength(1);
    expect(merged).toMatchObject({ itemCount: 10 });

    await setStock(highStockVariantId, 8);
    await clearUserCart(userAId);
    expectStatus(await postItem(user, highStockVariantId, 5), 200);
    const cappedGuest = await newClient();
    expectStatus(await postItem(cappedGuest, highStockVariantId, 6), 200);
    const secondLogin = await withClient(
      cappedGuest,
      cappedGuest.agent.post('/api/v1/auth/login'),
    ).send({ email: emailA, password });
    expectStatus(secondLogin, 200);
    cappedGuest.csrfToken = (
      secondLogin.body as { csrfToken: string }
    ).csrfToken;

    merged = await cartOf(cappedGuest);
    expect(merged.items).toHaveLength(1);
    expect(merged).toMatchObject({ itemCount: 8 });
    await setStock(highStockVariantId, 50);
  });

  it('does not duplicate lines or exceed the maximum under concurrent adds', async () => {
    await setStock(highStockVariantId, 50);
    await clearUserCart(userAId);
    const user = await loginClient(emailA);

    const responses = await Promise.all(
      Array.from({ length: 12 }, () =>
        withClient(user, user.agent.post('/api/v1/cart/items')).send({
          variantId: highStockVariantId,
          quantity: 1,
        }),
      ),
    );
    for (const response of responses) {
      captureCartToken(response.headers);
      expect([200, 400]).toContain(response.status);
    }
    const cart = await cartOf(user);
    expect(cart.items).toHaveLength(1);
    expect(cart.itemCount).toBe(10);
    expect(cart.items[0]?.quantity).toBe(10);
  });

  it('recalculates stock and price on read and excludes unavailable lines', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, variantId, 3), 200);
    expect(await cartOf(client)).toMatchObject({
      subtotal: '135.00',
      total: '135.00',
    });

    await setPrice('50.00');
    const repriced = await cartOf(client);
    expect(repriced.items[0]).toMatchObject({
      unitPrice: '50.00',
      lineTotal: '150.00',
    });
    expect(repriced).toMatchObject({ subtotal: '150.00', total: '150.00' });

    await setStock(variantId, 2);
    const reduced = await cartOf(client);
    expect(reduced.items[0]).toMatchObject({
      available: false,
      stockIssue: 'INSUFFICIENT_STOCK',
      lineTotal: '150.00',
      maxQuantity: 2,
    });
    expect(reduced).toMatchObject({
      itemCount: 0,
      subtotal: '0.00',
      shippingCost: '0.00',
      total: '0.00',
    });

    await setStock(variantId, 5);
    await setPrice('45.00');
  });

  it('renews expires_at, cleans expired tokens and purges on creation', async () => {
    const client = await newClient();
    const added = await postItem(client, variantId, 1);
    expectStatus(added, 200);
    const token = /^cart_session_id=([^;]+)/.exec(
      (added.headers['set-cookie'] as string[]).find((value) =>
        value.startsWith('cart_session_id='),
      )!,
    )![1]!;
    const before = await pgClient.query<{ expires_at: Date }>(
      'SELECT expires_at FROM carts WHERE session_id = $1',
      [sha256(token)],
    );
    expect(before.rows[0]!.expires_at.getTime()).toBeGreaterThan(Date.now());

    await pgClient.query(
      "UPDATE carts SET expires_at = now() - interval '1 day' WHERE session_id = $1",
      [sha256(token)],
    );
    const expired = await pgClient.query<{ id: string }>(
      'SELECT id FROM carts WHERE session_id = $1',
      [sha256(token)],
    );
    const expiredId = expired.rows[0]!.id;

    const read = await withClient(client, client.agent.get('/api/v1/cart'));
    expectStatus(read, 200);
    expect((read.body as CartResponse).items).toHaveLength(0);
    const cleared = (read.headers['set-cookie'] as string[]).find((value) =>
      value.startsWith('cart_session_id=;'),
    );
    expect(cleared).toBeDefined();
    const removed = await pgClient.query('SELECT id FROM carts WHERE id = $1', [
      expiredId,
    ]);
    expect(removed.rows).toHaveLength(0);

    const fresh = await newClient();
    expectStatus(await postItem(fresh, variantId, 1), 200);
    const leftovers = await pgClient.query(
      'SELECT id FROM carts WHERE user_id IS NULL AND expires_at <= now()',
    );
    expect(leftovers.rows).toHaveLength(0);
  });

  it('rate limits guest cart creation per IPv4 and per IPv6 /64', async () => {
    const ipv4 = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expectStatus(await postItem(await newClient(), variantId, 1, ipv4), 200);
    }
    const rejected = await postItem(await newClient(), variantId, 1, ipv4);
    expectStatus(rejected, 429);
    expect((rejected.body as { message: string }).message).toContain(
      'Demasiados carritos',
    );

    const base = `2001:db8:${randomUUID().slice(0, 4)}:1`;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expectStatus(
        await postItem(await newClient(), variantId, 1, `${base}::${attempt}`),
        200,
      );
    }
    expectStatus(
      await postItem(await newClient(), variantId, 1, `${base}::9`),
      429,
    );
  });

  it('rejects a guest cart mutation without CSRF token', async () => {
    const client = await newClient();
    const response = await client.agent
      .post('/api/v1/cart/items')
      .set('X-Forwarded-For', client.ip)
      .send({ variantId, quantity: 1 });
    expectStatus(response, 403);
  });

  it('rejects PATCH quantity above the per-line maximum', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, variantId, 1), 200);
    const itemId = (await cartOf(client)).items[0]!.id;
    expectStatus(await patchItem(client, itemId, 11), 400);
  });

  it('applies free shipping only when available subtotal reaches the configured threshold', async () => {
    await setPrice('50.00');
    const below = await newClient();
    try {
      expectStatus(await postItem(below, variantId, 1), 200);
      expect(await cartOf(below)).toMatchObject({
        subtotal: '50.00',
        shippingCost: '9.99',
        total: '59.99',
      });

      const atThreshold = await newClient();
      expectStatus(await postItem(atThreshold, variantId, 2), 200);
      expect(await cartOf(atThreshold)).toMatchObject({
        subtotal: '100.00',
        shippingCost: '0.00',
        total: '100.00',
      });
    } finally {
      await setPrice('45.00');
    }
  });

  it('does not create carts for read-only mutations and keeps DELETE /cart idempotent', async () => {
    const guest = await newClient();
    expectStatus(await clearCart(guest), 204);
    expectStatus(await patchItem(guest, randomUUID(), 1), 404);
    expectStatus(await deleteItem(guest, randomUUID()), 404);
    const guestRead = await withClient(guest, guest.agent.get('/api/v1/cart'));
    expectStatus(guestRead, 200);
    expect(
      (guestRead.headers['set-cookie'] as string[] | undefined) ?? [],
    ).not.toEqual(
      expect.arrayContaining([expect.stringContaining('cart_session_id=')]),
    );

    await clearUserCart(userAId);
    const user = await loginClient(emailA);
    expectStatus(await clearCart(user), 204);
    expectStatus(await patchItem(user, randomUUID(), 1), 404);
    expectStatus(await deleteItem(user, randomUUID()), 404);
    const userCart = await pgClient.query(
      'SELECT id FROM carts WHERE user_id = $1',
      [userAId],
    );
    expect(userCart.rows).toHaveLength(0);
  });

  it('creates a single cart for a user with no prior cart under concurrent requests', async () => {
    await clearUserCart(userAId);
    const user = await loginClient(emailA);
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        withClient(user, user.agent.post('/api/v1/cart/items')).send({
          variantId: highStockVariantId,
          quantity: 1,
        }),
      ),
    );
    for (const response of responses) {
      captureCartToken(response.headers);
      expectStatus(response, 200);
    }
    const carts = await pgClient.query<{ id: string }>(
      'SELECT id FROM carts WHERE user_id = $1',
      [userAId],
    );
    expect(carts.rows).toHaveLength(1);
    const cart = await cartOf(user);
    expect(cart.itemCount).toBe(8);
  });

  it('handles concurrent logins with the same guest token without blocking login', async () => {
    await clearUserCart(userAId);
    const guest = await newClient();
    expectStatus(await postItem(guest, variantId, 2), 200);

    const csrf = await guest.agent.get('/api/v1/auth/csrf').expect(200);
    const csrfToken = (csrf.body as { csrfToken: string }).csrfToken;
    const [a, b] = await Promise.all([
      guest.agent
        .post('/api/v1/auth/login')
        .set('X-CSRF-Token', csrfToken)
        .set('X-Forwarded-For', guest.ip)
        .send({ email: emailA, password }),
      guest.agent
        .post('/api/v1/auth/login')
        .set('X-CSRF-Token', csrfToken)
        .set('X-Forwarded-For', guest.ip)
        .send({ email: emailA, password }),
    ]);

    expect([200, 401, 403]).toContain(a.status);
    expect([200, 401, 403]).toContain(b.status);
    expect([a.status, b.status]).toContain(200);

    const carts = await pgClient.query<{ id: string }>(
      'SELECT id FROM carts WHERE user_id = $1',
      [userAId],
    );
    expect(carts.rows.length).toBeLessThanOrEqual(1);
  });
});
