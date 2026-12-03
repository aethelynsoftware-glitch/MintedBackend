import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication, Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Client } from 'pg';
import Stripe from 'stripe';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import {
  resetValidatedEnvironmentCacheForTests,
  validateEnvironment,
} from '../src/config/env.validation';
import { MailService } from '../src/mail/mail.service';
import { OrderExpirationService } from '../src/orders/order-expiration.service';
import { PaymentsService } from '../src/payments/payments.service';
import { hashPassword } from '../src/security/password-hasher';

type TestRequest = ReturnType<
  ReturnType<typeof request>['post'] | ReturnType<typeof request>['get']
>;

interface TestClient {
  agent: ReturnType<typeof request.agent>;
  csrfToken: string;
  ip: string;
}

interface OrderItemBody {
  id: string;
  variantId: string;
  productName: string;
  size: string;
  color: string;
  unitPrice: string;
  quantity: number;
  totalPrice: string;
}

interface OrderBody {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  subtotal: string;
  shippingCost: string;
  discountAmount: string;
  total: string;
  paymentStatus: string;
  paymentMethod: string | null;
  fulfillmentStatus: string;
  shippingAddress: Record<string, unknown>;
  notes: string | null;
  createdAt: string;
  items: OrderItemBody[];
  guestAccessToken?: string;
  qrPayment?: {
    qrId: string;
    imageDataUrl: string;
    expiresAt: string;
    bankReference: string | null;
  } | null;
}

interface CreateOrderResponse {
  order: OrderBody;
  idempotencyReplayed: boolean;
}

interface VariantFixture {
  id: string;
  productId: string;
  name: string;
  size: string;
  color: string;
}

interface OrderRow {
  id: string;
  user_id: string | null;
  guest_access_token_hash: string | null;
  idempotency_key: string | null;
  idempotency_scope: string | null;
  stock_deducted_at: Date | null;
  stock_released_at: Date | null;
  fulfillment_status: string;
  payment_status: string;
  subtotal: string;
  shipping_cost: string;
  discount_amount: string;
  total: string;
}

function expectStatus(response: { status: number }, status: number): void {
  expect(response.status).toBe(status);
}

function firstSetCookie(
  headers: Record<string, unknown>,
  name: string,
): string | undefined {
  const cookies = headers['set-cookie'];
  if (!Array.isArray(cookies)) {
    return undefined;
  }
  return cookies.find(
    (value): value is string =>
      typeof value === 'string' && value.startsWith(`${name}=`),
  );
}

function orderResponse(body: unknown): CreateOrderResponse {
  return body as CreateOrderResponse;
}

describe('Orders (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let failingMailApp: INestApplication<App>;
  let pgClient: Client;
  let previousNodeEnv: string | undefined;
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const fixtureId = randomUUID();
  const prefix = `e2e-orders-${fixtureId.slice(0, 8)}`;
  const password = 'OrdersE2E-Password-123!';
  const emailA = `${prefix}-a@example.test`;
  const emailB = `${prefix}-b@example.test`;
  const cartTokens: string[] = [];
  const orderCounterYear = new Date().getUTCFullYear();
  let ipCounter = 0;
  let initialOrderCounter: number | undefined;

  let categoryId: string;
  let activeProductId: string;
  let secondaryProductId: string;
  let archivedProductId: string;
  let archiveLaterProductId: string;
  let rollbackProductId: string;
  let lastUnitProductId: string;
  let crossProductId: string;
  let uniqueNumbersProductId: string;
  let idempotentProductId: string;
  let expirationProductId: string;
  let mailFailureProductId: string;
  let overflowProductId: string;
  let deadlockProductId: string;
  let mergeProductId: string;
  let userAId: string;
  let userBId: string;

  const variants: Record<string, VariantFixture> = {};
  function fixture(name: string): VariantFixture {
    const value = variants[name];
    if (!value) throw new Error(`Missing order test fixture: ${name}`);
    return value;
  }

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error('Orders e2e tests require TEST_DATABASE_URL=minted_test');
    }

    previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET ??=
      'orders-e2e-secret-with-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.CLOUDFLARE_PROXY_CIDRS = '';
    process.env.GUEST_CART_CREATE_LIMIT = '1000';
    process.env.GUEST_CART_CREATE_WINDOW_SECONDS = '60';
    process.env.CART_MAX_LINE_QUANTITY = '10';
    process.env.CART_TTL_DAYS = '30';
    process.env.ORDER_PAYMENT_TIMEOUT_MINUTES = '30';
    process.env.QR_MOCK_ENABLED = 'true';
    process.env.QR_MOCK_TTL_MINUTES = '20';
    process.env.QR_MOCK_BOB_PER_USD = '7.00';
    process.env.STRIPE_LEGACY_ENABLED = 'true';
    process.env.STRIPE_SECRET_KEY = 'sk_test_local_fixture';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_local_fixture';
    resetValidatedEnvironmentCacheForTests();

    const databaseUrl = new URL(testDbUrl);
    databaseUrl.searchParams.delete('schema');
    pgClient = new Client({ connectionString: databaseUrl.toString() });
    await pgClient.connect();
    const orderCounter = await pgClient.query<{ last_value: number }>(
      'SELECT last_value FROM order_counters WHERE year = $1',
      [orderCounterYear],
    );
    initialOrderCounter = orderCounter.rows[0]?.last_value;

    categoryId = randomUUID();
    await pgClient.query(
      `INSERT INTO categories (id, name, slug, updated_at)
       VALUES ($1, $2, $3, now())`,
      [categoryId, `${prefix} category`, `${prefix}-category`],
    );

    activeProductId = await createProduct(`${prefix} active`, '45.00');
    secondaryProductId = await createProduct(`${prefix} secondary`, '20.00');
    archivedProductId = await createProduct(
      `${prefix} archived`,
      '30.00',
      'ARCHIVED',
    );
    archiveLaterProductId = await createProduct(
      `${prefix} archive later`,
      '25.00',
    );
    rollbackProductId = await createProduct(`${prefix} rollback`, '10.00');
    lastUnitProductId = await createProduct(`${prefix} last unit`, '15.00');
    crossProductId = await createProduct(`${prefix} cross`, '10.00');
    uniqueNumbersProductId = await createProduct(
      `${prefix} unique numbers`,
      '5.00',
    );
    idempotentProductId = await createProduct(`${prefix} idempotent`, '12.00');
    expirationProductId = await createProduct(`${prefix} expiration`, '30.00');
    mailFailureProductId = await createProduct(
      `${prefix} mail failure`,
      '8.00',
    );
    overflowProductId = await createProduct(`${prefix} overflow`, '9.00');
    deadlockProductId = await createProduct(`${prefix} deadlock`, '11.00');
    mergeProductId = await createProduct(`${prefix} merge race`, '7.00');

    variants.a = await createVariant(activeProductId, 'M', 'Negro', 50);
    variants.b = await createVariant(activeProductId, 'L', 'Azul', 50);
    variants.c = await createVariant(secondaryProductId, 'S', 'Blanco', 50);
    variants.archived = await createVariant(archivedProductId, 'M', 'Verde', 5);
    variants.archiveLater = await createVariant(
      archiveLaterProductId,
      'M',
      'Gris',
      5,
    );
    variants.rollbackOne = await createVariant(
      rollbackProductId,
      'M',
      'Rojo',
      10,
    );
    variants.rollbackTwo = await createVariant(
      rollbackProductId,
      'L',
      'Azul',
      10,
    );
    const rollbackIds = [
      fixture('rollbackOne').id,
      fixture('rollbackTwo').id,
    ].sort();
    await setStock(rollbackIds[0]!, 10);
    await setStock(rollbackIds[1]!, 1);
    variants.lastUnitTwo = await createVariant(
      lastUnitProductId,
      'S',
      'Negro',
      1,
    );
    variants.lastUnitTwenty = await createVariant(
      lastUnitProductId,
      'M',
      'Negro',
      1,
    );
    variants.crossX = await createVariant(crossProductId, 'M', 'Negro', 10);
    variants.crossY = await createVariant(crossProductId, 'L', 'Blanco', 10);
    variants.unique = await createVariant(
      uniqueNumbersProductId,
      'M',
      'Negro',
      20,
    );
    variants.idempotent = await createVariant(
      idempotentProductId,
      'M',
      'Negro',
      10,
    );
    variants.expiration = await createVariant(
      expirationProductId,
      'M',
      'Negro',
      5,
    );
    variants.mailFailure = await createVariant(
      mailFailureProductId,
      'M',
      'Negro',
      5,
    );
    variants.overflow = await createVariant(overflowProductId, 'M', 'Negro', 2);
    variants.deadlockX = await createVariant(
      deadlockProductId,
      'M',
      'Negro',
      40,
    );
    variants.deadlockY = await createVariant(
      deadlockProductId,
      'L',
      'Blanco',
      40,
    );
    variants.merge = await createVariant(mergeProductId, 'M', 'Negro', 10);

    userAId = randomUUID();
    userBId = randomUUID();
    await pgClient.query(
      `INSERT INTO users
         (id, email, password_hash, first_name, last_name, role, updated_at)
       VALUES
         ($1, $2, $3, 'Orders', 'A', 'CUSTOMER', now()),
         ($4, $5, $6, 'Orders', 'B', 'CUSTOMER', now())`,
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
    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApplication(app, validateEnvironment(process.env));
    await app.init();

    const failingMailModule: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        enqueueOrderConfirmation: () =>
          Promise.reject(new Error('smtp unavailable')),
      })
      .compile();
    failingMailApp = failingMailModule.createNestApplication();
    configureApplication(failingMailApp, validateEnvironment(process.env));
    await failingMailApp.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (failingMailApp) {
      await failingMailApp.close();
    }
    if (pgClient) {
      try {
        await pgClient.query(
          'DELETE FROM payment_events WHERE order_id IN (SELECT id FROM orders WHERE customer_email LIKE $1)',
          [`${prefix}%`],
        );
        await pgClient.query(
          'DELETE FROM orders WHERE customer_email LIKE $1',
          [`${prefix}%`],
        );
        await pgClient.query(
          'DELETE FROM carts WHERE user_id = ANY($1::uuid[])',
          [[userAId, userBId]],
        );
        if (cartTokens.length) {
          const sessionHashes = cartTokens.map((token) =>
            createHash('sha256').update(token).digest('hex'),
          );
          await pgClient.query(
            'DELETE FROM carts WHERE session_id = ANY($1::varchar[])',
            [sessionHashes],
          );
        }
        // Defence in depth for a test that aborts before a cookie is captured.
        await pgClient.query(
          `DELETE FROM carts
           WHERE id IN (
             SELECT DISTINCT ci.cart_id
             FROM cart_items ci
             JOIN product_variants pv ON pv.id = ci.product_variant_id
             JOIN products p ON p.id = pv.product_id
             WHERE p.category_id = $1
           )`,
          [categoryId],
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
        if (initialOrderCounter === undefined) {
          await pgClient.query('DELETE FROM order_counters WHERE year = $1', [
            orderCounterYear,
          ]);
        } else {
          await pgClient.query(
            'UPDATE order_counters SET last_value = $2, updated_at = now() WHERE year = $1',
            [orderCounterYear, initialOrderCounter],
          );
        }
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

  async function createProduct(
    name: string,
    price: string,
    status = 'ACTIVE',
  ): Promise<string> {
    const productId = randomUUID();
    const slug = `${prefix}-${randomUUID().slice(0, 8)}`;
    await pgClient.query(
      `INSERT INTO products
         (id, category_id, sku, name, slug, description, price, status, style, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'Orders fixture', $6, $7::product_status, 'Casual', now())`,
      [
        productId,
        categoryId,
        `${prefix}-${productId.slice(0, 8)}`,
        name,
        slug,
        price,
        status,
      ],
    );
    return productId;
  }

  async function createVariant(
    productId: string,
    size: string,
    color: string,
    stock: number,
  ): Promise<VariantFixture> {
    const variantId = randomUUID();
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES ($1, $2, $3, $4, $5, '#000000', $6, now())`,
      [
        variantId,
        productId,
        `${prefix}-${variantId.slice(0, 8)}`,
        size,
        color,
        stock,
      ],
    );
    const name = await pgClient.query<{ name: string }>(
      'SELECT name FROM products WHERE id = $1',
      [productId],
    );
    return {
      id: variantId,
      productId,
      name: name.rows[0]!.name,
      size,
      color,
    };
  }

  async function setStock(variantId: string, stock: number): Promise<void> {
    await pgClient.query(
      'UPDATE product_variants SET stock_quantity = $2 WHERE id = $1',
      [variantId, stock],
    );
  }

  async function stockOf(variantId: string): Promise<number> {
    const result = await pgClient.query<{ stock_quantity: number }>(
      'SELECT stock_quantity FROM product_variants WHERE id = $1',
      [variantId],
    );
    return result.rows[0]!.stock_quantity;
  }

  async function deadlockCount(): Promise<number> {
    const result = await pgClient.query<{ deadlocks: string }>(
      `SELECT deadlocks::text AS deadlocks
       FROM pg_stat_database
       WHERE datname = current_database()`,
    );
    return Number(result.rows[0]!.deadlocks);
  }

  async function clearUserCart(userId: string): Promise<void> {
    await pgClient.query('DELETE FROM carts WHERE user_id = $1', [userId]);
  }

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.100.${(ipCounter % 200) + 1}`;
  }

  function captureCartToken(headers: Record<string, unknown>): void {
    const cookie = firstSetCookie(headers, 'cart_session_id');
    if (!cookie) {
      return;
    }
    const match = /^cart_session_id=([^;]+)/.exec(cookie);
    if (match?.[1]) {
      cartTokens.push(match[1]);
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

  async function newClient(
    server: App = app.getHttpServer(),
    ip = nextIp(),
  ): Promise<TestClient> {
    const agent = request.agent(server);
    const csrf = await agent
      .get('/api/v1/auth/csrf')
      .set('X-Forwarded-For', ip)
      .expect(200);
    const csrfToken = (csrf.body as { csrfToken: string }).csrfToken;
    return { agent, csrfToken, ip };
  }

  async function loginClient(email: string): Promise<TestClient> {
    const client = await newClient();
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
    variantId: string,
    quantity: number,
  ) {
    const response = await withClient(
      client,
      client.agent.post('/api/v1/cart/items'),
    ).send({ variantId, quantity });
    captureCartToken(response.headers);
    return response;
  }

  function shippingPayload(email = `${prefix}-guest@example.test`) {
    return {
      shippingAddress: {
        fullName: 'Guest Buyer',
        email,
        phone: '+1 555 0100',
        addressLine1: '1 Main Street',
        city: 'Springfield',
        state: 'IL',
        postalCode: '62701',
        country: 'us',
      },
      paymentMethod: 'credit_card',
      notes: 'Leave at the door',
    };
  }

  async function postOrder(
    client: TestClient,
    payload: string | object = shippingPayload(),
    idempotencyKey?: string,
  ) {
    let target = withClient(client, client.agent.post('/api/v1/orders'));
    if (idempotencyKey) {
      target = target.set('Idempotency-Key', idempotencyKey);
    }
    return target.send(payload);
  }

  function getOrder(
    client: TestClient,
    orderNumber: string,
    guestToken?: string,
  ) {
    let target = withClient(
      client,
      client.agent.get(`/api/v1/orders/${orderNumber}`),
    );
    if (guestToken) {
      target = target.set('X-Order-Access-Token', guestToken);
    }
    return target;
  }

  async function guestWithItem(
    variantId: string,
    quantity = 1,
    server: App = app.getHttpServer(),
  ): Promise<TestClient> {
    const client = await newClient(server);
    const response = await postItem(client, variantId, quantity);
    expectStatus(response, 200);
    return client;
  }

  async function dbOrder(orderNumber: string): Promise<OrderRow> {
    const result = await pgClient.query<OrderRow>(
      'SELECT * FROM orders WHERE order_number = $1',
      [orderNumber],
    );
    expect(result.rows).toHaveLength(1);
    return result.rows[0]!;
  }

  it('creates a guest order from the server cart and exposes it only with the access secret', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, fixture('a').id, 2), 200);

    const response = await postOrder(
      client,
      shippingPayload(),
      'guest-order-key-0001',
    );
    expectStatus(response, 201);
    const body = orderResponse(response.body);
    expect(body.idempotencyReplayed).toBe(false);
    expect(body.order.orderNumber).toMatch(/^ORD-\d{4}-\d{4}$/);
    expect(body.order).toMatchObject({
      customerName: 'Guest Buyer',
      customerEmail: `${prefix}-guest@example.test`,
      customerPhone: '+1 555 0100',
      subtotal: '90.00',
      shippingCost: '9.99',
      discountAmount: '0.00',
      total: '99.99',
      paymentStatus: 'PENDING',
      paymentMethod: 'credit_card',
      fulfillmentStatus: 'PENDING',
      notes: 'Leave at the door',
    });
    expect(body.order.items).toHaveLength(1);
    expect(body.order.items[0]).toMatchObject({
      variantId: fixture('a').id,
      productName: fixture('a').name,
      size: 'M',
      color: 'Negro',
      unitPrice: '45.00',
      quantity: 2,
      totalPrice: '90.00',
    });
    expect(body.order.shippingAddress).toMatchObject({
      fullName: 'Guest Buyer',
      country: 'US',
      postalCode: '62701',
    });
    expect(body.order.guestAccessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const row = await dbOrder(body.order.orderNumber);
    expect(row.user_id).toBeNull();
    expect(row.stock_deducted_at).not.toBeNull();
    expect(row.stock_released_at).toBeNull();
    expect(row.guest_access_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.idempotency_key).toBe('guest-order-key-0001');
    expect(row.idempotency_scope).toMatch(/^guest:[0-9a-f]{64}$/);
    expect(await stockOf(fixture('a').id)).toBe(48);

    const cartItems = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id IS NULL)',
    );
    expect(Number(cartItems.rows[0]!.count)).toBeGreaterThanOrEqual(0);
    const orderItems = await pgClient.query(
      'SELECT id FROM order_items WHERE order_id = $1',
      [row.id],
    );
    expect(orderItems.rows).toHaveLength(1);

    const outbox = await pgClient.query(
      'SELECT id FROM mail_outbox WHERE order_id = $1',
      [row.id],
    );
    expect(outbox.rows).toHaveLength(1);

    const token = body.order.guestAccessToken!;
    const read = await getOrder(client, body.order.orderNumber, token);
    expectStatus(read, 200);
    expect((read.body as OrderBody).orderNumber).toBe(body.order.orderNumber);

    expectStatus(await getOrder(client, body.order.orderNumber), 404);
    expectStatus(
      await getOrder(client, body.order.orderNumber, 'wrong-access-token'),
      404,
    );
  });

  it('derives ownership from the access token and ignores client-supplied userId', async () => {
    await clearUserCart(userAId);
    const userA = await loginClient(emailA);
    expectStatus(await postItem(userA, fixture('a').id, 1), 200);

    const spoofed = {
      ...shippingPayload(),
      userId: userBId,
      total: '0.01',
    };
    expectStatus(await postOrder(userA, spoofed), 400);

    const response = await postOrder(userA);
    expectStatus(response, 201);
    const body = orderResponse(response.body).order;
    expect(body.guestAccessToken).toBeUndefined();

    const row = await dbOrder(body.orderNumber);
    expect(row.user_id).toBe(userAId);

    const userB = await loginClient(emailB);
    expectStatus(await getOrder(userB, body.orderNumber), 404);
    expectStatus(await getOrder(userA, body.orderNumber), 200);
    expectStatus(await getOrder(await newClient(), body.orderNumber), 404);
  });

  it('deducts several lines, snapshots prices and applies free shipping from settings', async () => {
    const baselineA = await stockOf(fixture('a').id);
    const baselineC = await stockOf(fixture('c').id);
    const client = await guestWithItem(fixture('a').id, 2);
    expectStatus(await postItem(client, fixture('c').id, 1), 200);

    const response = await postOrder(client);
    expectStatus(response, 201);
    const body = orderResponse(response.body).order;

    expect(body).toMatchObject({
      subtotal: '110.00',
      shippingCost: '0.00',
      discountAmount: '0.00',
      total: '110.00',
    });
    expect(body.items).toHaveLength(2);
    const byVariant = new Map(body.items.map((item) => [item.variantId, item]));
    expect(byVariant.get(fixture('a').id)).toMatchObject({
      unitPrice: '45.00',
      quantity: 2,
      totalPrice: '90.00',
    });
    expect(byVariant.get(fixture('c').id)).toMatchObject({
      unitPrice: '20.00',
      quantity: 1,
      totalPrice: '20.00',
    });
    expect(await stockOf(fixture('a').id)).toBe(baselineA - 2);
    expect(await stockOf(fixture('c').id)).toBe(baselineC - 1);
  });

  it('rolls back every previous stock deduction when one line cannot be fulfilled', async () => {
    const ids = [fixture('rollbackOne').id, fixture('rollbackTwo').id].sort();
    const successful = ids[0]!;
    const failing = ids[1]!;
    await setStock(successful, 10);
    await setStock(failing, 1);

    const client = await newClient();
    expectStatus(await postItem(client, successful, 1), 200);
    expectStatus(await postItem(client, failing, 1), 200);
    await setStock(failing, 0);

    const response = await postOrder(client);
    expectStatus(response, 400);
    expect((response.body as { message: string }).message).toContain(
      'Stock insuficiente',
    );
    expect(await stockOf(successful)).toBe(10);
    expect(await stockOf(failing)).toBe(0);

    const orders = await pgClient.query(
      'SELECT id FROM orders WHERE customer_email LIKE $1',
      [`${prefix}-guest@example.test`],
    );
    const orderIds = orders.rows.map((row) => (row as { id: string }).id);
    if (orderIds.length) {
      const itemCount = await pgClient.query(
        'SELECT id FROM order_items WHERE order_id = ANY($1::uuid[]) AND product_variant_id = ANY($2::uuid[])',
        [orderIds, [successful, failing]],
      );
      expect(itemCount.rows).toHaveLength(0);
    }
  });

  it('rechecks product status after waiting for a concurrent catalog edit', async () => {
    const client = await guestWithItem(fixture('archiveLater').id, 1);
    const backend = await pgClient.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid',
    );
    await pgClient.query('BEGIN');
    let pending: ReturnType<typeof postOrder> | undefined;
    try {
      await pgClient.query(
        "UPDATE products SET status='ARCHIVED' WHERE id=$1",
        [archiveLaterProductId],
      );
      pending = postOrder(client);
      let waiting = false;
      for (let attempt = 0; attempt < 40 && !waiting; attempt += 1) {
        const result = await pgClient.query<{ blocked: boolean }>(
          'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked',
          [backend.rows[0]!.pid],
        );
        waiting = result.rows[0]!.blocked;
        if (!waiting)
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBe(true);
      await pgClient.query('COMMIT');
      const response = await pending;
      expectStatus(response, 400);
      expect(await stockOf(fixture('archiveLater').id)).toBe(5);
    } finally {
      await pgClient.query('ROLLBACK');
      if (pending) await pending;
      await pgClient.query("UPDATE products SET status='ACTIVE' WHERE id=$1", [
        archiveLaterProductId,
      ]);
    }
  });

  it('rejects an archived product without deducting stock and rejects an empty cart', async () => {
    const client = await newClient();
    expectStatus(await postItem(client, fixture('archiveLater').id, 1), 200);
    await pgClient.query(
      "UPDATE products SET status = 'ARCHIVED' WHERE id = $1",
      [archiveLaterProductId],
    );

    try {
      const response = await postOrder(client);
      expectStatus(response, 400);
      expect((response.body as { message: string }).message).toContain(
        'Producto no disponible',
      );
      expect(await stockOf(fixture('archiveLater').id)).toBe(5);
    } finally {
      await pgClient.query(
        "UPDATE products SET status = 'ACTIVE' WHERE id = $1",
        [archiveLaterProductId],
      );
    }

    const empty = await newClient();
    const emptyResponse = await postOrder(empty);
    expectStatus(emptyResponse, 400);
    expect((emptyResponse.body as { message: string }).message).toContain(
      'carrito',
    );
  });

  it('replays the same Idempotency-Key without deducting stock twice', async () => {
    const client = await guestWithItem(fixture('idempotent').id, 2);
    const first = await postOrder(
      client,
      shippingPayload(),
      'guest-idempotent-0001',
    );
    expectStatus(first, 201);
    const created = orderResponse(first.body);
    expect(created.order.guestAccessToken).toBeDefined();
    expect(await stockOf(fixture('idempotent').id)).toBe(8);

    const second = await postOrder(
      client,
      shippingPayload(),
      'guest-idempotent-0001',
    );
    expectStatus(second, 201);
    const replayed = orderResponse(second.body);
    expect(replayed.idempotencyReplayed).toBe(true);
    expect(replayed.order.id).toBe(created.order.id);
    expect(replayed.order.orderNumber).toBe(created.order.orderNumber);
    expect(replayed.order.guestAccessToken).toBeUndefined();
    expect(await stockOf(fixture('idempotent').id)).toBe(8);

    const count = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM orders WHERE idempotency_key = $1',
      ['guest-idempotent-0001'],
    );
    expect(count.rows[0]!.count).toBe('1');
  });

  it('replays a concurrent duplicate checkout instead of failing on the emptied cart', async () => {
    const client = await guestWithItem(fixture('idempotent').id, 1);
    const before = await stockOf(fixture('idempotent').id);

    const responses = await Promise.all([
      postOrder(client, shippingPayload(), 'guest-idempotent-race-0001'),
      postOrder(client, shippingPayload(), 'guest-idempotent-race-0001'),
    ]);

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const bodies = responses.map((response) => orderResponse(response.body));
    expect(bodies[0]!.order.id).toBe(bodies[1]!.order.id);
    expect(
      bodies.filter((body) => body.idempotencyReplayed === false),
    ).toHaveLength(1);
    expect(
      bodies.filter((body) => body.idempotencyReplayed === true),
    ).toHaveLength(1);
    expect(await stockOf(fixture('idempotent').id)).toBe(before - 1);
  });

  it('rejects a reused Idempotency-Key with a different payload using 422', async () => {
    const client = await guestWithItem(fixture('idempotent').id, 1);
    const before = await stockOf(fixture('idempotent').id);
    const key = 'guest-idempotent-payload-0001';
    expectStatus(await postOrder(client, shippingPayload(), key), 201);

    const changedPayload = shippingPayload();
    changedPayload.shippingAddress.fullName = 'Different Buyer';
    const rejected = await postOrder(client, changedPayload, key);

    expectStatus(rejected, 422);
    expect((rejected.body as { message: string }).message).toContain(
      'otro payload',
    );
    expect(await stockOf(fixture('idempotent').id)).toBe(before - 1);
    const count = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM orders WHERE idempotency_key = $1',
      [key],
    );
    expect(count.rows[0]!.count).toBe('1');
  });

  it('rejects a reused Idempotency-Key when the same cart gets different lines', async () => {
    const client = await guestWithItem(fixture('idempotent').id, 1);
    const beforeC = await stockOf(fixture('c').id);
    const key = 'guest-idempotent-cart-lines-0001';
    expectStatus(await postOrder(client, shippingPayload(), key), 201);

    expectStatus(await postItem(client, fixture('c').id, 1), 200);
    const rejected = await postOrder(client, shippingPayload(), key);

    expectStatus(rejected, 422);
    expect((rejected.body as { message: string }).message).toContain(
      'otro carrito',
    );
    expect(await stockOf(fixture('c').id)).toBe(beforeC);
    const count = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM orders WHERE idempotency_key = $1',
      [key],
    );
    expect(count.rows[0]!.count).toBe('1');
  });

  it('rejects a reused Idempotency-Key after the user cart is replaced', async () => {
    await clearUserCart(userAId);
    const userA = await loginClient(emailA);
    expectStatus(await postItem(userA, fixture('idempotent').id, 1), 200);
    const key = 'user-idempotent-cart-id-0001';
    expectStatus(await postOrder(userA, shippingPayload(), key), 201);

    await clearUserCart(userAId);
    expectStatus(await postItem(userA, fixture('idempotent').id, 1), 200);
    const rejected = await postOrder(userA, shippingPayload(), key);

    expectStatus(rejected, 422);
    expect((rejected.body as { message: string }).message).toContain(
      'otro payload',
    );
    const count = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM orders WHERE idempotency_key = $1',
      [key],
    );
    expect(count.rows[0]!.count).toBe('1');
    await clearUserCart(userAId);
  });

  it('returns identical 404 bodies and app headers for missing and wrong-token orders', async () => {
    const client = await guestWithItem(fixture('idempotent').id, 1);
    const created = await postOrder(client);
    expectStatus(created, 201);
    const orderNumber = orderResponse(created.body).order.orderNumber;
    const markerToken = 'SENSITIVE-GUEST-TOKEN-MUST-NOT-BE-LOGGED-0123456789';

    const capturedLogs: string[] = [];
    const capture = (...args: unknown[]): void => {
      capturedLogs.push(args.map((value) => String(value)).join(' '));
    };
    const spies = [
      jest.spyOn(Logger.prototype, 'log').mockImplementation(capture),
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
      jest.spyOn(Logger.prototype, 'error').mockImplementation(capture),
      jest.spyOn(Logger.prototype, 'debug').mockImplementation(capture),
      jest.spyOn(Logger.prototype, 'verbose').mockImplementation(capture),
    ];

    const { missing, wrongToken, createdWithToken } = await (async () => {
      try {
        const otherGuest = await guestWithItem(fixture('idempotent').id, 1);
        // Both probes use a fresh client/IP so the rate-limit counters match
        // and the whole header set can be compared literally.
        const missingClient = await newClient();
        const wrongTokenClient = await newClient();
        return {
          missing: await getOrder(missingClient, 'ORD-2999-0001'),
          wrongToken: await getOrder(
            wrongTokenClient,
            orderNumber,
            markerToken,
          ),
          createdWithToken: await postOrder(otherGuest),
        };
      } finally {
        for (const spy of spies) {
          spy.mockRestore();
        }
      }
    })();

    expectStatus(missing, 404);
    expectStatus(wrongToken, 404);
    expect(wrongToken.body).toEqual(missing.body);
    expectStatus(createdWithToken, 201);
    const issuedToken = orderResponse(createdWithToken.body).order
      .guestAccessToken;
    expect(issuedToken).toBeTruthy();
    expect(capturedLogs.join('\n')).not.toContain(markerToken);
    expect(capturedLogs.join('\n')).not.toContain(issuedToken!);

    const stableHeaders = (headers: Record<string, unknown>) => {
      const copy = { ...headers };
      delete copy.date;
      delete copy.connection;
      delete copy['keep-alive'];
      delete copy['transfer-encoding'];
      return copy;
    };
    expect(stableHeaders(wrongToken.headers)).toEqual(
      stableHeaders(missing.headers),
    );
    expect(JSON.stringify(wrongToken.body)).not.toContain(markerToken);
    expect(JSON.stringify(wrongToken.headers)).not.toContain(markerToken);
  });

  it('returns 409 and rolls back when the yearly order sequence is exhausted', async () => {
    const year = new Date().getUTCFullYear();
    const original = await pgClient.query<{ last_value: number }>(
      'SELECT last_value FROM order_counters WHERE year = $1',
      [year],
    );
    const client = await guestWithItem(fixture('overflow').id, 1);
    const beforeStock = await stockOf(fixture('overflow').id);
    const beforeItems = await pgClient.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM order_items WHERE product_variant_id = $1',
      [fixture('overflow').id],
    );

    try {
      await pgClient.query(
        `INSERT INTO order_counters (year, last_value, updated_at)
         VALUES ($1, 9999, now())
         ON CONFLICT (year)
         DO UPDATE SET last_value = 9999, updated_at = now()`,
        [year],
      );

      const response = await postOrder(client);
      expectStatus(response, 409);
      expect((response.body as { message: string }).message).toContain('rango');

      expect(await stockOf(fixture('overflow').id)).toBe(beforeStock);
      const counter = await pgClient.query<{ last_value: number }>(
        'SELECT last_value FROM order_counters WHERE year = $1',
        [year],
      );
      expect(counter.rows[0]!.last_value).toBe(9999);
      const afterItems = await pgClient.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM order_items WHERE product_variant_id = $1',
        [fixture('overflow').id],
      );
      expect(afterItems.rows[0]!.count).toBe(beforeItems.rows[0]!.count);
    } finally {
      if (original.rows[0]) {
        await pgClient.query(
          'UPDATE order_counters SET last_value = $2, updated_at = now() WHERE year = $1',
          [year, original.rows[0].last_value],
        );
      } else {
        await pgClient.query('DELETE FROM order_counters WHERE year = $1', [
          year,
        ]);
      }
    }
  });

  it.each(['patch', 'delete'] as const)(
    'serializes %s of a cart line with checkout cart locking',
    async (operation) => {
      const client = await guestWithItem(fixture('merge').id, 1);
      const cart = await withClient(client, client.agent.get('/api/v1/cart'));
      const itemId = (cart.body as { items: Array<{ id: string }> }).items[0]!
        .id;
      const token = cartTokens[cartTokens.length - 1]!;
      const hash = createHash('sha256').update(token).digest('hex');
      await pgClient.query('BEGIN');
      let mutation: Promise<{ status: number }> | undefined;
      let settled = false;
      try {
        await pgClient.query(
          'SELECT id FROM carts WHERE session_id = $1 FOR UPDATE',
          [hash],
        );
        const req =
          operation === 'patch'
            ? client.agent
                .patch(`/api/v1/cart/items/${itemId}`)
                .send({ quantity: 2 })
            : client.agent.delete(`/api/v1/cart/items/${itemId}`);
        mutation = withClient(client, req).then((response) => {
          settled = true;
          return response;
        });
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        expect(settled).toBe(false);
      } finally {
        await pgClient.query('ROLLBACK');
        if (mutation) await mutation;
      }
      expect((await mutation).status).toBe(200);
      const checkout = await postOrder(client);
      if (operation === 'patch') {
        expectStatus(checkout, 201);
        expect(orderResponse(checkout.body).order.items[0]!.quantity).toBe(2);
      } else {
        expectStatus(checkout, 400);
      }
    },
  );

  it.each(['patch', 'delete'] as const)(
    'keeps checkout consistent with concurrent %s',
    async (operation) => {
      const client = await guestWithItem(fixture('merge').id, 1);
      const cart = await withClient(client, client.agent.get('/api/v1/cart'));
      const itemId = (cart.body as { items: Array<{ id: string }> }).items[0]!
        .id;
      const req =
        operation === 'patch'
          ? client.agent
              .patch(`/api/v1/cart/items/${itemId}`)
              .send({ quantity: 2 })
          : client.agent.delete(`/api/v1/cart/items/${itemId}`);
      const [checkout, mutation] = await Promise.all([
        postOrder(client),
        withClient(client, req),
      ]);
      if (checkout.status === 201) {
        const quantity = orderResponse(checkout.body).order.items[0]!.quantity;
        if (operation === 'patch' && mutation.status === 200)
          expect(quantity).toBe(2);
        else {
          expectStatus(mutation, 404);
          expect(quantity).toBe(1);
        }
      } else {
        expect(operation).toBe('delete');
        expectStatus(checkout, 400);
        expectStatus(mutation, 200);
      }
    },
  );

  it('does not deadlock when guest checkout races guest-cart merge', async () => {
    for (let iteration = 0; iteration < 2; iteration += 1) {
      const client = await guestWithItem(fixture('merge').id, 1);
      const started = Date.now();
      const [checkout, login] = await Promise.all([
        postOrder(client),
        withClient(client, client.agent.post('/api/v1/auth/login')).send({
          email: emailA,
          password,
        }),
      ]);
      expect(Date.now() - started).toBeLessThan(5_000);
      expectStatus(login, 200);
      expect([201, 400]).toContain(checkout.status);
      await clearUserCart(userAId);
    }
  });

  it('keeps one lock order for simultaneous checkout, crossed carts and merge', async () => {
    const before = await deadlockCount();
    const started = Date.now();
    const checkouts: Array<ReturnType<typeof postOrder>> = [];

    for (let index = 0; index < 5; index += 1) {
      const client = await guestWithItem(fixture('deadlockX').id, 1);
      expectStatus(await postItem(client, fixture('deadlockY').id, 1), 200);
      checkouts.push(postOrder(client));
    }

    const reversed = await newClient();
    expectStatus(await postItem(reversed, fixture('deadlockY').id, 1), 200);
    expectStatus(await postItem(reversed, fixture('deadlockX').id, 1), 200);
    checkouts.push(postOrder(reversed));

    // Login merges this guest cart into the user cart while all checkouts run.
    const mergeGuest = await newClient();
    expectStatus(await postItem(mergeGuest, fixture('deadlockY').id, 1), 200);
    expectStatus(await postItem(mergeGuest, fixture('deadlockX').id, 1), 200);
    const login = withClient(
      mergeGuest,
      mergeGuest.agent.post('/api/v1/auth/login'),
    ).send({ email: emailA, password });

    const [settled, loginResponse] = await Promise.all([
      Promise.allSettled(checkouts),
      login,
    ]);

    expect(Date.now() - started).toBeLessThan(8_000);
    expectStatus(loginResponse, 200);
    expect(
      settled.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 500,
      ),
    ).toEqual(Array.from({ length: checkouts.length }, () => 201));
    expect(await deadlockCount()).toBe(before);
    await clearUserCart(userAId);
  });

  it('allows X-Order-Access-Token only from the configured CORS origin', async () => {
    const allowedOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
    const preflight = (origin: string) =>
      request(app.getHttpServer())
        .options('/api/v1/orders/ORD-2026-0001')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'x-order-access-token');

    const allowed = await preflight(allowedOrigin);
    expect([200, 204]).toContain(allowed.status);
    expect(allowed.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(
      String(allowed.headers['access-control-allow-headers']).toLowerCase(),
    ).toContain('x-order-access-token');

    const denied = await preflight('https://attacker.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows exactly one of two concurrent buyers to take the last unit', async () => {
    const clients = await Promise.all([
      guestWithItem(fixture('lastUnitTwo').id, 1),
      guestWithItem(fixture('lastUnitTwo').id, 1),
    ]);
    const responses = await Promise.all(
      clients.map((client) => postOrder(client)),
    );
    const successes = responses.filter((response) => response.status === 201);
    expect(successes).toHaveLength(1);
    expect(
      responses.filter((response) => response.status === 400),
    ).toHaveLength(1);
    expect(await stockOf(fixture('lastUnitTwo').id)).toBe(0);
  });

  it('allows exactly one of twenty concurrent buyers to take the last unit', async () => {
    const clients = await Promise.all(
      Array.from({ length: 20 }, () =>
        guestWithItem(fixture('lastUnitTwenty').id, 1),
      ),
    );
    const responses = await Promise.all(
      clients.map((client) => postOrder(client)),
    );
    expect(
      responses.filter((response) => response.status === 201),
    ).toHaveLength(1);
    expect(
      responses.filter((response) => response.status === 400),
    ).toHaveLength(19);
    expect(await stockOf(fixture('lastUnitTwenty').id)).toBe(0);
  });

  it('does not deadlock or oversell crossed A+B and B+A carts', async () => {
    const first = await newClient();
    expectStatus(await postItem(first, fixture('crossX').id, 1), 200);
    expectStatus(await postItem(first, fixture('crossY').id, 1), 200);

    const second = await newClient();
    expectStatus(await postItem(second, fixture('crossY').id, 1), 200);
    expectStatus(await postItem(second, fixture('crossX').id, 1), 200);

    const responses = await Promise.all([postOrder(first), postOrder(second)]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(await stockOf(fixture('crossX').id)).toBe(8);
    expect(await stockOf(fixture('crossY').id)).toBe(8);
  });

  it('generates unique order numbers under concurrency', async () => {
    const clients = await Promise.all(
      Array.from({ length: 10 }, () => guestWithItem(fixture('unique').id, 1)),
    );
    const responses = await Promise.all(
      clients.map((client) => postOrder(client)),
    );
    expect(responses.map((response) => response.status)).toEqual(
      Array.from({ length: 10 }, () => 201),
    );
    const numbers = responses.map(
      (response) => orderResponse(response.body).order.orderNumber,
    );
    expect(new Set(numbers).size).toBe(10);
    expect(await stockOf(fixture('unique').id)).toBe(10);
  });

  it('keeps the order successful when the confirmation outbox fails', async () => {
    const client = await guestWithItem(
      fixture('mailFailure').id,
      1,
      failingMailApp.getHttpServer(),
    );
    const response = await postOrder(client);
    expectStatus(response, 201);
    const body = orderResponse(response.body).order;
    const row = await dbOrder(body.orderNumber);
    const outbox = await pgClient.query(
      'SELECT id FROM mail_outbox WHERE order_id = $1',
      [row.id],
    );
    expect(outbox.rows).toHaveLength(0);
    expect(await stockOf(fixture('mailFailure').id)).toBe(4);
  });

  it('authorizes payment intents and derives the amount from the order', async () => {
    const variant = await createVariant(expirationProductId, 'L', 'Blanco', 5);
    const client = await guestWithItem(variant.id, 1);
    const response = await postOrder(client);
    const order = orderResponse(response.body).order;
    const foreign = await newClient();
    const service = app.get(PaymentsService);
    const create = jest.fn(
      (input: {
        amount: number;
        currency: string;
        metadata: { orderId: string };
      }) =>
        Promise.resolve({
          id: 'pi_auth_fixture',
          client_secret: 'local_client_secret',
          ...input,
        }),
    );
    const stub = { paymentIntents: { create } } as unknown as Stripe;
    const spy = jest
      .spyOn(service as unknown as { stripe: () => Stripe }, 'stripe')
      .mockReturnValue(stub);
    try {
      const denied = await withClient(
        foreign,
        foreign.agent.post('/api/v1/payments/create-intent'),
      ).send({ orderId: order.id });
      expectStatus(denied, 404);
      expect(create).not.toHaveBeenCalled();
      await pgClient.query(
        "UPDATE orders SET stripe_intent_started_at = now() - interval '24 hours' WHERE id = $1",
        [order.id],
      );
      const stale = await withClient(
        client,
        client.agent.post('/api/v1/payments/create-intent'),
      )
        .set('X-Order-Access-Token', order.guestAccessToken!)
        .send({ orderId: order.id });
      expectStatus(stale, 409);
      expect(create).not.toHaveBeenCalled();
      await pgClient.query(
        'UPDATE orders SET stripe_intent_started_at = NULL WHERE id = $1',
        [order.id],
      );
      const allowed = await withClient(
        client,
        client.agent.post('/api/v1/payments/create-intent'),
      )
        .set('X-Order-Access-Token', order.guestAccessToken!)
        .send({ orderId: order.id });
      expectStatus(allowed, 200);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: Math.round(Number(order.total) * 100),
          currency: 'usd',
          metadata: { orderId: order.id },
        }),
        expect.anything(),
      );
      const stored = await pgClient.query<{ stripe_payment_intent_id: string }>(
        'SELECT stripe_payment_intent_id FROM orders WHERE id=$1',
        [order.id],
      );
      expect(stored.rows[0]!.stripe_payment_intent_id).toBe('pi_auth_fixture');
    } finally {
      spy.mockRestore();
    }
  });

  it('verifies signed Stripe bytes, deduplicates failure and records late success', async () => {
    const client = await guestWithItem(fixture('expiration').id, 1);
    const response = await postOrder(client);
    expectStatus(response, 201);
    const order = orderResponse(response.body).order;
    const intentId = `pi_${randomUUID().replaceAll('-', '')}`;
    await pgClient.query(
      'UPDATE orders SET stripe_payment_intent_id = $2 WHERE id = $1',
      [order.id, intentId],
    );
    const stripe = new Stripe('sk_test_local_fixture');
    const sendEvent = async (
      type: string,
      eventId: string,
      invalid = false,
    ) => {
      const amount = Math.round(Number(order.total) * 100);
      const raw = JSON.stringify({
        id: eventId,
        object: 'event',
        type,
        data: {
          object: {
            id: intentId,
            object: 'payment_intent',
            amount,
            amount_received: type === 'payment_intent.succeeded' ? amount : 0,
            currency: 'usd',
            metadata: { orderId: order.id },
          },
        },
      });
      const signature = stripe.webhooks.generateTestHeaderString({
        payload: raw,
        secret: 'whsec_local_fixture',
      });
      return request(app.getHttpServer())
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', signature)
        .send(invalid ? `${raw} ` : raw);
    };
    const before = await stockOf(fixture('expiration').id);
    const eventId = `evt_${randomUUID()}`;
    expectStatus(
      await sendEvent('payment_intent.payment_failed', eventId, true),
      400,
    );
    await pgClient.query(
      "UPDATE orders SET created_at = now() - interval '31 minutes' WHERE id = $1",
      [order.id],
    );
    const [responses] = await Promise.all([
      Promise.all([
        sendEvent('payment_intent.payment_failed', eventId),
        sendEvent('payment_intent.payment_failed', eventId),
      ]),
      app.get(OrderExpirationService).releaseExpiredOrder(order.id),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await stockOf(fixture('expiration').id)).toBe(before + 1);
    const events = await pgClient.query(
      'SELECT id FROM payment_events WHERE provider_event_id = $1',
      [eventId],
    );
    expect(events.rowCount).toBe(1);
    expectStatus(
      await sendEvent('payment_intent.succeeded', `evt_${randomUUID()}`),
      200,
    );
    const updated = await dbOrder(order.orderNumber);
    expect(updated.fulfillment_status).toBe('CANCELLED');
    expect(updated.payment_status).toBe('REFUND_PENDING');
    expect(await stockOf(fixture('expiration').id)).toBe(before + 1);
  });

  it('accepts a signed successful payment and marks the order paid', async () => {
    const variant = await createVariant(expirationProductId, 'XL', 'Azul', 5);
    const client = await guestWithItem(variant.id, 1);
    const order = orderResponse((await postOrder(client)).body).order;
    const intentId = `pi_${randomUUID().replaceAll('-', '')}`;
    await pgClient.query(
      'UPDATE orders SET stripe_payment_intent_id = $2 WHERE id = $1',
      [order.id, intentId],
    );
    const amount = Math.round(Number(order.total) * 100);
    const payload = JSON.stringify({
      id: `evt_${randomUUID()}`,
      object: 'event',
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: intentId,
          object: 'payment_intent',
          amount,
          amount_received: amount,
          currency: 'usd',
          metadata: { orderId: order.id },
        },
      },
    });
    const signature = new Stripe(
      'sk_test_local_fixture',
    ).webhooks.generateTestHeaderString({
      payload,
      secret: 'whsec_local_fixture',
    });
    const result = await request(app.getHttpServer())
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature)
      .send(payload);
    expectStatus(result, 200);
    const updated = await dbOrder(order.orderNumber);
    expect(updated.payment_status).toBe('PAID');
    expect(updated.fulfillment_status).toBe('PROCESSING');
    expect(await stockOf(variant.id)).toBe(4);
  });

  it('lists only the authenticated customer orders with stable pagination and tracking', async () => {
    const ownId = randomUUID();
    const otherId = randomUUID();
    const ownEmail = `${prefix}-history@example.test`;
    const otherEmail = `${prefix}-history-other@example.test`;
    const firstId = randomUUID();
    const secondId = randomUUID();
    const otherOrderId = randomUUID();
    const numbers = ['ORD-2098-6001', 'ORD-2098-6002', 'ORD-2098-6003'];
    try {
      await pgClient.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, updated_at)
        VALUES ($1,$2,$3,'History','Owner','CUSTOMER',now()), ($4,$5,$3,'History','Other','CUSTOMER',now())`,
        [ownId, ownEmail, await hashPassword(password), otherId, otherEmail],
      );
      await pgClient.query(
        `INSERT INTO orders (id, order_number, user_id, customer_name, customer_email, subtotal, shipping_cost, discount_amount, total, payment_status, fulfillment_status, shipping_address_snapshot, tracking_code, created_at, updated_at)
        VALUES ($1,$2,$3,'Owner',$4,10,0,0,10,'PENDING','PENDING','{}','TRACK-OWNER',now() - interval '1 day',now()),
               ($5,$6,$3,'Owner',$4,10,0,0,10,'PENDING','PENDING','{}',NULL,now(),now()),
               ($7,$8,$9,'Other',$10,10,0,0,10,'PENDING','PENDING','{}','TRACK-OTHER',now(),now())`,
        [
          firstId,
          numbers[0],
          ownId,
          ownEmail,
          secondId,
          numbers[1],
          otherOrderId,
          numbers[2],
          otherId,
          otherEmail,
        ],
      );
      await pgClient.query(
        `INSERT INTO order_items (id, order_id, product_variant_id, product_name, size, color, unit_price, quantity, total_price)
         VALUES ($1, $2, $3, 'Historical item', 'M', 'Black', 10, 1, 10)`,
        [randomUUID(), firstId, fixture('expiration').id],
      );
      const anonymous = await request(app.getHttpServer()).get(
        '/api/v1/orders/my-orders',
      );
      expectStatus(anonymous, 401);
      const owner = await loginClient(ownEmail);
      const first = await withClient(
        owner,
        owner.agent.get('/api/v1/orders/my-orders?page=1&limit=1'),
      );
      expectStatus(first, 200);
      const firstBody = first.body as {
        data: Array<{ id: string; trackingCode: string | null }>;
        meta: {
          page: number;
          limit: number;
          total: number;
          totalPages: number;
        };
      };
      expect(firstBody.meta).toEqual({
        page: 1,
        limit: 1,
        total: 2,
        totalPages: 2,
      });
      expect(firstBody.data.map((order) => order.id)).toEqual([secondId]);
      expect(first.headers['cache-control']).toBe('private, no-store');
      const second = await withClient(
        owner,
        owner.agent.get('/api/v1/orders/my-orders?page=2&limit=1'),
      );
      const secondBody = second.body as {
        data: Array<{ id: string; trackingCode: string | null }>;
      };
      expect(secondBody.data).toMatchObject([
        { id: firstId, trackingCode: 'TRACK-OWNER' },
      ]);
      const detail = await withClient(
        owner,
        owner.agent.get(`/api/v1/orders/${numbers[0]}`),
      );
      expectStatus(detail, 200);
      expect(detail.body).toMatchObject({
        trackingCode: 'TRACK-OWNER',
        items: [
          {
            productName: 'Historical item',
            unitPrice: '10.00',
            totalPrice: '10.00',
          },
        ],
      });
      const empty = await withClient(
        owner,
        owner.agent.get('/api/v1/orders/my-orders?page=3&limit=1'),
      );
      expect(empty.body).toMatchObject({
        data: [],
        meta: { total: 2, totalPages: 2 },
      });
      expectStatus(
        await withClient(
          owner,
          owner.agent.get(`/api/v1/orders/${numbers[2]}`),
        ),
        404,
      );
      expectStatus(
        await withClient(
          owner,
          owner.agent.get('/api/v1/orders/my-orders?limit=101'),
        ),
        400,
      );
      expect(JSON.stringify([first.body, second.body])).not.toContain(
        'TRACK-OTHER',
      );
      expect(JSON.stringify([first.body, second.body])).not.toContain(
        'stripePaymentIntentId',
      );
    } finally {
      await pgClient.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [
        [firstId, secondId, otherOrderId],
      ]);
      await pgClient.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [ownId, otherId],
      ]);
    }
  });

  it('releases stock exactly once for an expired unpaid order', async () => {
    const client = await guestWithItem(fixture('expiration').id, 2);
    const response = await postOrder(client);
    expectStatus(response, 201);
    const body = orderResponse(response.body).order;
    const row = await dbOrder(body.orderNumber);
    expect(await stockOf(fixture('expiration').id)).toBe(3);

    await pgClient.query(
      "UPDATE orders SET created_at = now() - interval '31 minutes' WHERE id = $1",
      [row.id],
    );

    const expiration = app.get(OrderExpirationService);
    await expect(expiration.releaseExpiredOrder(row.id)).resolves.toBe(true);
    expect(await stockOf(fixture('expiration').id)).toBe(5);

    const released = await dbOrder(body.orderNumber);
    expect(released.fulfillment_status).toBe('CANCELLED');
    expect(released.payment_status).toBe('PENDING');
    expect(released.stock_released_at).not.toBeNull();

    await expect(expiration.releaseExpiredOrder(row.id)).resolves.toBe(false);
    expect(await stockOf(fixture('expiration').id)).toBe(5);
  });

  it('confirms a guest QR once and keeps its stock deducted', async () => {
    const variant = fixture('expiration');
    const stockBefore = await stockOf(variant.id);
    const client = await guestWithItem(variant.id);
    const payload = {
      ...shippingPayload(),
      paymentMethod: 'qr_banco_economico',
    };
    const response = await postOrder(client, payload, 'qr-purchase-guest-0001');
    expectStatus(response, 201);
    const { order } = orderResponse(response.body);
    const qr = order.qrPayment!;
    expect(order.paymentStatus).toBe('PENDING');
    expect(qr).toMatchObject({
      amount: (Number(order.total) * 7).toFixed(2),
      currency: 'BOB',
      reference: order.orderNumber,
      merchant: 'MINTED - Banco Económico S.A.',
      canSimulate: true,
      bankReference: null,
    });
    expect(qr.imageDataUrl).toMatch(/^data:image\/svg\+xml[;,]/);
    expect(Date.parse(qr.expiresAt)).toBeGreaterThan(Date.now());
    const duplicate = await postOrder(
      client,
      payload,
      'qr-purchase-guest-0001',
    );
    expectStatus(duplicate, 201);
    expect(orderResponse(duplicate.body)).toMatchObject({
      idempotencyReplayed: true,
      order: { orderNumber: order.orderNumber, qrPayment: { qrId: qr.qrId } },
    });

    const endpoint = '/api/v1/payments/qr/mock-webhook';
    await withClient(client, client.agent.post(endpoint))
      .send({ qrId: qr.qrId })
      .expect(404);

    const approve = () =>
      withClient(client, client.agent.post(endpoint))
        .set('X-Order-Access-Token', order.guestAccessToken!)
        .send({ qrId: qr.qrId })
        .expect(200);
    const [first, replay] = await Promise.all([approve(), approve()]);
    expect(first.body).toEqual(replay.body);
    expect(first.body).toMatchObject({ status: 'PAID' });

    const paid = await getOrder(
      client,
      order.orderNumber,
      order.guestAccessToken,
    );
    expectStatus(paid, 200);
    const paidOrder = paid.body as OrderBody;
    expect(paidOrder).toMatchObject({
      paymentStatus: 'PAID',
      fulfillmentStatus: 'PROCESSING',
      qrPayment: { qrId: qr.qrId },
    });
    expect(paidOrder.qrPayment?.bankReference).toMatch(/^BANEC-MOCK-/);
    expect(await stockOf(variant.id)).toBe(stockBefore - 1);
    const events = await pgClient.query(
      "SELECT id FROM payment_events WHERE order_id = $1 AND event_type = 'qr.approved'",
      [order.id],
    );
    expect(events.rowCount).toBe(1);
  });

  it('rejects an expired QR and releases the reserved stock exactly once', async () => {
    const variant = fixture('expiration');
    const stockBefore = await stockOf(variant.id);
    const client = await guestWithItem(variant.id);
    const response = await postOrder(client, {
      ...shippingPayload(),
      paymentMethod: 'qr_banco_economico',
    });
    expectStatus(response, 201);
    const { order } = orderResponse(response.body);
    expect(await stockOf(variant.id)).toBe(stockBefore - 1);
    await pgClient.query(
      "UPDATE orders SET qr_expires_at = now() - interval '1 minute' WHERE id = $1",
      [order.id],
    );

    await withClient(
      client,
      client.agent.post('/api/v1/payments/qr/mock-webhook'),
    )
      .set('X-Order-Access-Token', order.guestAccessToken!)
      .send({ qrId: order.qrPayment!.qrId })
      .expect(409);
    const expiration = app.get(OrderExpirationService);
    await expect(expiration.releaseExpiredOrder(order.id)).resolves.toBe(true);
    await expect(expiration.releaseExpiredOrder(order.id)).resolves.toBe(false);
    expect(await stockOf(variant.id)).toBe(stockBefore);
    expect(await dbOrder(order.orderNumber)).toMatchObject({
      fulfillment_status: 'CANCELLED',
      payment_status: 'FAILED',
    });
  });
});
