import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Client } from 'pg';
import Stripe from 'stripe';
import { PaymentsService } from '../src/payments/payments.service';
import { OutboxDispatcherService } from '../src/mail/outbox-dispatcher.service';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import {
  resetValidatedEnvironmentCacheForTests,
  validateEnvironment,
} from '../src/config/env.validation';
import { hashPassword } from '../src/security/password-hasher';

describe('Admin catalog (real PostgreSQL e2e)', () => {
  const url = process.env.TEST_DATABASE_URL;
  const prefix = `admin-e2e-${randomUUID().slice(0, 8)}`;
  const password = 'Admin-E2E-Password-123!';
  const adminId = randomUUID(),
    customerId = randomUUID(),
    categoryId = randomUUID();
  let db: Client;
  let app: INestApplication<App>;
  let previousEnv: string | undefined;
  let ipCounter = 10;
  beforeAll(async () => {
    if (!url || new URL(url).pathname !== '/minted_test')
      throw new Error('Expected minted_test');
    previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = url;
    process.env.JWT_SECRET ??=
      'admin-e2e-secret-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.CLOUDFLARE_PROXY_CIDRS = '';
    process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
    process.env.MAIL_TRANSPORT = 'mock';
    resetValidatedEnvironmentCacheForTests();
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(
      'INSERT INTO categories (id,name,slug,updated_at) VALUES ($1,$2,$3,now())',
      [categoryId, `${prefix} category`, prefix],
    );
    await db.query(
      `INSERT INTO users (id,email,password_hash,first_name,last_name,role,updated_at)
      VALUES ($1,$2,$3,'Admin','Test','ADMIN',now()),($4,$5,$3,'Customer','Test','CUSTOMER',now())`,
      [
        adminId,
        `${prefix}-admin@example.test`,
        await hashPassword(password),
        customerId,
        `${prefix}-customer@example.test`,
      ],
    );
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    configureApplication(app, validateEnvironment(process.env));
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
    if (db) {
      await db.query('DELETE FROM products WHERE category_id=$1', [categoryId]);
      await db.query('DELETE FROM categories WHERE id=$1', [categoryId]);
      await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        [adminId, customerId],
      ]);
      await db.end();
    }
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
    resetValidatedEnvironmentCacheForTests();
  });
  async function login(role: 'admin' | 'customer') {
    const agent = request.agent(app.getHttpServer());
    const ip = `198.51.100.${ipCounter++}`;
    const csrf = await agent
      .get('/api/v1/auth/csrf')
      .set('X-Forwarded-For', ip)
      .expect(200);
    const csrfToken = (csrf.body as { csrfToken: string }).csrfToken;
    const logged = await agent
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .set('X-CSRF-Token', csrfToken)
      .send({ email: `${prefix}-${role}@example.test`, password })
      .expect(200);
    return { agent, csrf: (logged.body as { csrfToken: string }).csrfToken };
  }
  it('enforces admin and CSRF, validates, creates, searches, edits stock, and archives', async () => {
    const admin = await login('admin');
    const customer = await login('customer');
    const body = {
      categoryId,
      sku: `${prefix}_sku`,
      name: `${prefix} shirt`,
      slug: prefix,
      description: 'Shirt',
      price: '20.00',
      compareAtPrice: '30.00',
      badge: 'Nuevo',
      variants: [
        {
          sku: `${prefix}-v`,
          size: 'M',
          colorName: 'Black',
          colorHex: '#000000',
          stockQuantity: 5,
        },
      ],
      images: [
        {
          url: 'https://example.test/image.jpg',
          displayOrder: 0,
          isHover: false,
        },
      ],
    };
    await request(app.getHttpServer())
      .get('/api/v1/admin/products')
      .expect(401);
    await customer.agent.get('/api/v1/admin/products').expect(403);
    await customer.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', customer.csrf)
      .send(body)
      .expect(403);
    await admin.agent.post('/api/v1/admin/products').send(body).expect(403);
    await admin.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', admin.csrf)
      .send({ ...body, price: '-1' })
      .expect(400);
    await admin.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', admin.csrf)
      .send({ ...body, compareAtPrice: '10.00' })
      .expect(400);
    const created = await admin.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', admin.csrf)
      .send(body)
      .expect(201);
    const product = created.body as {
      id: string;
      variants: Array<{ id: string }>;
    };
    await admin.agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', admin.csrf)
      .send(body)
      .expect(409);
    const listed = await admin.agent
      .get('/api/v1/admin/products')
      .query({ search: `${prefix}_sku`, limit: 1 })
      .expect(200);
    expect((listed.body as { data: Array<{ id: string }> }).data[0]!.id).toBe(
      product.id,
    );
    const low = await admin.agent
      .get('/api/v1/admin/inventory/low-stock')
      .expect(200);
    expect(
      (low.body as { data: Array<{ id: string }> }).data.some(
        (v) => v.id === product.variants[0]!.id,
      ),
    ).toBe(true);
    await admin.agent
      .put(`/api/v1/admin/products/${product.id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        price: '21.00',
        images: [
          {
            url: 'https://example.test/new.jpg',
            displayOrder: 0,
            isHover: false,
          },
        ],
      })
      .expect(200);
    const images = await db.query<{ url: string }>(
      'SELECT url FROM product_images WHERE product_id=$1',
      [product.id],
    );
    expect(images.rows).toEqual([{ url: 'https://example.test/new.jpg' }]);
    await admin.agent
      .post(`/api/v1/admin/products/${product.id}/variants`)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        sku: `${prefix}-invalid`,
        size: 'XXL',
        colorName: 'White',
        colorHex: '#ffffff',
        stockQuantity: 1,
      })
      .expect(400);
    const extra = await admin.agent
      .post(`/api/v1/admin/products/${product.id}/variants`)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        sku: `${prefix}-extra`,
        size: 'L',
        colorName: 'White',
        colorHex: '#ffffff',
        stockQuantity: 6,
      })
      .expect(201);
    const extraId = (extra.body as { id: string }).id;
    await admin.agent
      .put(`/api/v1/admin/products/${product.id}/variants/${extraId}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        sku: `${prefix}-extra`,
        size: 'L',
        colorName: 'White',
        colorHex: '#ffffff',
        stockQuantity: 3,
      })
      .expect(200);
    await admin.agent
      .put(
        `/api/v1/admin/products/${product.id}/variants/${product.variants[0]!.id}/stock`,
      )
      .set('X-CSRF-Token', admin.csrf)
      .send({ stockQuantity: 9 })
      .expect(200);
    await admin.agent
      .put(
        `/api/v1/admin/products/${randomUUID()}/variants/${product.variants[0]!.id}/stock`,
      )
      .set('X-CSRF-Token', admin.csrf)
      .send({ stockQuantity: 2 })
      .expect(404);
    await admin.agent
      .delete(`/api/v1/admin/products/${product.id}`)
      .set('X-CSRF-Token', admin.csrf)
      .expect(200);
    const row = await db.query<{ status: string }>(
      'SELECT status FROM products WHERE id=$1',
      [product.id],
    );
    expect(row.rows[0]!.status).toBe('ARCHIVED');
  });
  it('restricts order administration and serializes shipment changes', async () => {
    const admin = await login('admin');
    const customer = await login('customer');
    const id = randomUUID();
    try {
      await db.query(
        `INSERT INTO orders (id, order_number, customer_name, customer_email, subtotal, shipping_cost, discount_amount, total, payment_status, fulfillment_status, shipping_address_snapshot, updated_at)
        VALUES ($1,$2,'Logistics Test',$3,10,0,0,10,'PAID','PROCESSING','{}',now())`,
        [id, 'ORD-2097-0001', `${prefix}-buyer@example.test`],
      );
      await request(app.getHttpServer())
        .get('/api/v1/admin/orders')
        .expect(401);
      await customer.agent.get('/api/v1/admin/orders').expect(403);
      await customer.agent
        .patch(`/api/v1/admin/orders/${id}/status`)
        .set('X-CSRF-Token', customer.csrf)
        .send({ status: 'SHIPPED', trackingCode: 'TRACK-1' })
        .expect(403);
      await admin.agent
        .patch(`/api/v1/admin/orders/${id}/status`)
        .send({ status: 'SHIPPED', trackingCode: 'TRACK-1' })
        .expect(403);
      await admin.agent
        .patch(`/api/v1/admin/orders/${id}/status`)
        .set('X-CSRF-Token', admin.csrf)
        .send({ status: 'SHIPPED' })
        .expect(400);
      const listed = await admin.agent
        .get('/api/v1/admin/orders')
        .query({ search: 'Logistics Test', status: 'PROCESSING', limit: 1 })
        .expect(200);
      expect(
        (listed.body as { data: Array<{ id: string }> }).data.map(
          (order) => order.id,
        ),
      ).toEqual([id]);
      const results = await Promise.all([
        admin.agent
          .patch(`/api/v1/admin/orders/${id}/status`)
          .set('X-CSRF-Token', admin.csrf)
          .send({ status: 'SHIPPED', trackingCode: 'TRACK-1' }),
        admin.agent
          .patch(`/api/v1/admin/orders/${id}/status`)
          .set('X-CSRF-Token', admin.csrf)
          .send({ status: 'SHIPPED', trackingCode: 'TRACK-1' }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      const outbox = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM mail_outbox WHERE order_id=$1 AND template='order_shipped'",
        [id],
      );
      expect(outbox.rows[0]!.count).toBe('1');
      await admin.agent
        .patch(`/api/v1/admin/orders/${id}/status`)
        .set('X-CSRF-Token', admin.csrf)
        .send({ status: 'DELIVERED' })
        .expect(200);
      await admin.agent
        .patch(`/api/v1/admin/orders/${id}/status`)
        .set('X-CSRF-Token', admin.csrf)
        .send({ status: 'CANCELLED' })
        .expect(409);
    } finally {
      await db.query('DELETE FROM orders WHERE id=$1', [id]);
    }
  });
  it('releases an unpaid reservation only once during concurrent cancellation', async () => {
    const admin = await login('admin');
    const productId = randomUUID(),
      variantId = randomUUID(),
      orderId = randomUUID();
    try {
      await db.query(
        `INSERT INTO products (id,category_id,sku,name,slug,description,price,updated_at) VALUES ($1,$2,$3,'Cancellation',$4,'test',10,now())`,
        [productId, categoryId, `${prefix}-cancel`, `${prefix}-cancel`],
      );
      await db.query(
        `INSERT INTO product_variants (id,product_id,sku,size,color_name,color_hex,stock_quantity,updated_at) VALUES ($1,$2,$3,'M','Black','#000000',3,now())`,
        [variantId, productId, `${prefix}-cancel-v`],
      );
      await db.query(
        `INSERT INTO orders (id,order_number,customer_name,customer_email,subtotal,shipping_cost,discount_amount,total,payment_status,fulfillment_status,shipping_address_snapshot,stock_deducted_at,updated_at) VALUES ($1,'ORD-2097-0002','Guest',$2,20,0,0,20,'PENDING','PENDING','{}',now(),now())`,
        [orderId, `${prefix}-cancel@example.test`],
      );
      await db.query(
        `INSERT INTO order_items (id,order_id,product_variant_id,product_name,size,color,unit_price,quantity,total_price) VALUES ($1,$2,$3,'Cancellation','M','Black',10,2,20)`,
        [randomUUID(), orderId, variantId],
      );
      const responses = await Promise.all(
        [1, 2].map(() =>
          admin.agent
            .patch(`/api/v1/admin/orders/${orderId}/status`)
            .set('X-CSRF-Token', admin.csrf)
            .send({ status: 'CANCELLED' }),
        ),
      );
      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 409,
      ]);
      const result = await db.query<{ stock_quantity: number }>(
        'SELECT stock_quantity FROM product_variants WHERE id=$1',
        [variantId],
      );
      expect(result.rows[0]!.stock_quantity).toBe(5);
    } finally {
      await db.query('DELETE FROM orders WHERE id=$1', [orderId]);
      await db.query('DELETE FROM products WHERE id=$1', [productId]);
    }
  });
  it('refunds a paid cancellation once, reconciles signed updates and restores stock once', async () => {
    const admin = await login('admin');
    const productId = randomUUID(),
      variantId = randomUUID(),
      orderId = randomUUID();
    const intentId = `pi_${randomUUID().replaceAll('-', '')}`,
      refundId = `re_${randomUUID().replaceAll('-', '')}`;
    const stripe = new Stripe('sk_test_fixture');
    const refund = {
      id: refundId,
      object: 'refund',
      amount: 2000,
      currency: 'usd',
      payment_intent: intentId,
      status: 'pending',
    } as unknown as Stripe.Response<Stripe.Refund>;
    const create = jest
      .spyOn(stripe.refunds, 'create')
      .mockRejectedValueOnce(new Error('simulated outage'))
      .mockResolvedValue(refund);
    const retrieve = jest
      .spyOn(stripe.refunds, 'retrieve')
      .mockResolvedValue(refund);
    const service = app.get(PaymentsService);
    const stripeSpy = jest
      .spyOn(service as unknown as { stripe: () => Stripe }, 'stripe')
      .mockReturnValue(stripe);
    try {
      await db.query(
        `INSERT INTO products (id,category_id,sku,name,slug,description,price,updated_at) VALUES ($1,$2,$3,'Refund',$4,'test',10,now())`,
        [productId, categoryId, `${prefix}-refund`, `${prefix}-refund`],
      );
      await db.query(
        `INSERT INTO product_variants (id,product_id,sku,size,color_name,color_hex,stock_quantity,updated_at) VALUES ($1,$2,$3,'M','Black','#000000',3,now())`,
        [variantId, productId, `${prefix}-refund-v`],
      );
      await db.query(
        `INSERT INTO orders (id,order_number,customer_name,customer_email,subtotal,shipping_cost,discount_amount,total,payment_status,fulfillment_status,shipping_address_snapshot,stock_deducted_at,stripe_payment_intent_id,updated_at) VALUES ($1,'ORD-2097-0003','Guest',$2,20,0,0,20,'PAID','PROCESSING','{}',now(),$3,now())`,
        [orderId, `${prefix}-refund@example.test`, intentId],
      );
      await db.query(
        `INSERT INTO order_items (id,order_id,product_variant_id,product_name,size,color,unit_price,quantity,total_price) VALUES ($1,$2,$3,'Refund','M','Black',10,2,20)`,
        [randomUUID(), orderId, variantId],
      );
      await admin.agent
        .patch(`/api/v1/admin/orders/${orderId}/status`)
        .set('X-CSRF-Token', admin.csrf)
        .send({ status: 'CANCELLED' })
        .expect(503);
      const pending = await db.query<{ payment_status: string }>(
        'SELECT payment_status FROM orders WHERE id=$1',
        [orderId],
      );
      expect(pending.rows[0]!.payment_status).toBe('REFUND_PENDING');
      expect(await service.retryPendingRefunds()).toEqual({
        processed: 1,
        failed: 0,
      });
      const responses = await Promise.all(
        [1, 2].map(() =>
          admin.agent
            .patch(`/api/v1/admin/orders/${orderId}/status`)
            .set('X-CSRF-Token', admin.csrf)
            .send({ status: 'CANCELLED' }),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[0]![1]).toEqual(create.mock.calls[1]![1]);
      expect(retrieve).toHaveBeenCalledTimes(2);
      expect(
        (
          await db.query<{ stock_quantity: number }>(
            'SELECT stock_quantity FROM product_variants WHERE id=$1',
            [variantId],
          )
        ).rows[0]!.stock_quantity,
      ).toBe(5);
      const payload = JSON.stringify({
        id: `evt_${randomUUID()}`,
        object: 'event',
        type: 'refund.updated',
        data: { object: { ...refund, status: 'succeeded' } },
      });
      const signature = stripe.webhooks.generateTestHeaderString({
        payload,
        secret: 'whsec_test_fixture',
      });
      await request(app.getHttpServer())
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', signature)
        .send(payload)
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', signature)
        .send(payload)
        .expect(200);
      const order = await db.query<{ payment_status: string }>(
        'SELECT payment_status FROM orders WHERE id=$1',
        [orderId],
      );
      expect(order.rows[0]!.payment_status).toBe('REFUNDED');
      await admin.agent
        .patch(`/api/v1/admin/orders/${orderId}/status`)
        .set('X-CSRF-Token', admin.csrf)
        .send({ status: 'CANCELLED' })
        .expect(200);
      await db.query('DELETE FROM payment_events WHERE order_id=$1', [orderId]);
    } finally {
      stripeSpy.mockRestore();
      create.mockRestore();
      retrieve.mockRestore();
      await db.query('DELETE FROM payment_events WHERE order_id=$1', [orderId]);
      await db.query('DELETE FROM orders WHERE id=$1', [orderId]);
      await db.query('DELETE FROM products WHERE id=$1', [productId]);
    }
  });

  it('dispatches each local outbox row once under concurrency and leaves failures pending', async () => {
    const orderId = randomUUID();
    try {
      await db.query(
        `INSERT INTO orders (id,order_number,customer_name,customer_email,subtotal,shipping_cost,discount_amount,total,payment_status,fulfillment_status,shipping_address_snapshot,updated_at) VALUES ($1,'ORD-2097-0004','Guest',$2,10,0,0,10,'PENDING','PENDING','{}',now())`,
        [orderId, `${prefix}-mail@example.test`],
      );
      const ids = [randomUUID(), randomUUID()];
      for (const id of ids)
        await db.query(
          `INSERT INTO mail_outbox (id,order_id,template,payload) VALUES ($1,$2,'order_shipped',$3::jsonb)`,
          [
            id,
            orderId,
            JSON.stringify({
              orderNumber: 'ORD-2097-0004',
              customerEmail: `${prefix}-mail@example.test`,
              customerName: 'Guest',
              trackingCode: 'ABC',
            }),
          ],
        );
      const dispatcher = app.get(OutboxDispatcherService);
      const results = await Promise.all([
        dispatcher.dispatchBatch(1),
        dispatcher.dispatchBatch(1),
      ]);
      expect(results.reduce((sum, r) => sum + r.sent, 0)).toBe(2);
      const rows = await db.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM mail_outbox WHERE order_id=$1 AND processed_at IS NOT NULL',
        [orderId],
      );
      expect(rows.rows[0]!.count).toBe('2');
      await db.query(
        `INSERT INTO mail_outbox (id,order_id,template,payload) VALUES ($1,$2,'invalid','{}'::jsonb)`,
        [randomUUID(), orderId],
      );
      expect(await dispatcher.dispatchBatch(1)).toEqual({ sent: 0, failed: 1 });
    } finally {
      await db.query('DELETE FROM orders WHERE id=$1', [orderId]);
    }
  });
  it('calculates indexed dashboard aggregates for the chosen UTC cohort', async () => {
    const admin = await login('admin');
    const customer = await login('customer');
    const userId = randomUUID();
    const ids = Array.from({ length: 5 }, () => randomUUID());
    const outsideIds = [randomUUID(), randomUUID()];
    try {
      await db.query(
        `INSERT INTO users (id,email,password_hash,first_name,last_name,role,created_at,updated_at)
        VALUES ($1,$2,'unused','Cohort','User','CUSTOMER','2025-03-01T12:00:00Z',now())`,
        [userId, `${prefix}-analytics@example.test`],
      );
      await db.query(
        `INSERT INTO orders (id,order_number,customer_name,customer_email,subtotal,shipping_cost,discount_amount,total,payment_status,fulfillment_status,shipping_address_snapshot,created_at,updated_at)
        VALUES ($1,'ORD-2096-0001','A',$6,100,10,10,100,'PAID','PROCESSING','{}','2025-03-01T12:00:00Z',now()),
          ($2,'ORD-2096-0002','B',$6,50,0,0,50,'REFUNDED','CANCELLED','{}','2025-03-01T13:00:00Z',now()),
          ($3,'ORD-2096-0003','C',$6,20,0,0,20,'PENDING','PENDING','{}','2025-03-01T14:00:00Z',now()),
          ($4,'ORD-2096-0004','D',$6,30,0,0,30,'PAID','PROCESSING','{}','2025-03-02T12:00:00Z',now()),
          ($5,'ORD-2096-0005','E',$6,40,0,0,40,'REFUND_PENDING','CANCELLED','{}','2025-03-03T12:00:00Z',now())`,
        [...ids, `${prefix}-analytics@example.test`],
      );
      await db.query(
        `INSERT INTO orders (id,order_number,customer_name,customer_email,subtotal,shipping_cost,discount_amount,total,payment_status,fulfillment_status,shipping_address_snapshot,created_at,updated_at)
        VALUES ($1,'ORD-2096-0006','Before',$3,9,0,0,9,'PAID','PROCESSING','{}','2025-02-28T23:59:59.999Z',now()),
               ($2,'ORD-2096-0007','After',$3,9,0,0,9,'PAID','PROCESSING','{}','2025-03-05T00:00:00.000Z',now())`,
        [...outsideIds, `${prefix}-analytics@example.test`],
      );
      await request(app.getHttpServer())
        .get('/api/v1/admin/analytics/dashboard')
        .expect(401);
      await customer.agent.get('/api/v1/admin/analytics/dashboard').expect(403);
      await admin.agent
        .get('/api/v1/admin/analytics/dashboard')
        .query({ from: '2025-02-30', to: '2025-03-04' })
        .expect(400);
      await admin.agent
        .get('/api/v1/admin/analytics/dashboard')
        .query({ from: '2025-03-01', to: '2025-03-04', group: 'month' })
        .expect(400);
      const res = await admin.agent
        .get('/api/v1/admin/analytics/dashboard')
        .query({ from: '2025-03-01', to: '2025-03-04', group: 'day' })
        .expect(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toMatchObject({
        metrics: {
          totalOrders: 5,
          salesOrders: 3,
          grossRevenue: '230.00',
          netRevenue: '170.00',
          averageOrderValue: '56.67',
          newCustomers: 1,
        },
        orderStatuses: {
          PENDING: 1,
          PROCESSING: 2,
          SHIPPED: 0,
          DELIVERED: 0,
          CANCELLED: 2,
        },
        revenueSeries: [
          { date: '2025-03-01', grossRevenue: '160.00', netRevenue: '100.00' },
          { date: '2025-03-02', grossRevenue: '30.00', netRevenue: '30.00' },
          { date: '2025-03-03', grossRevenue: '40.00', netRevenue: '40.00' },
          { date: '2025-03-04', grossRevenue: '0.00', netRevenue: '0.00' },
        ],
      });
      const weekly = await admin.agent
        .get('/api/v1/admin/analytics/dashboard')
        .query({ from: '2025-03-01', to: '2025-03-04', group: 'week' })
        .expect(200);
      expect(
        (weekly.body as { revenueSeries: unknown[] }).revenueSeries,
      ).toEqual([
        { date: '2025-02-24', grossRevenue: '190.00', netRevenue: '130.00' },
        { date: '2025-03-03', grossRevenue: '40.00', netRevenue: '40.00' },
      ]);
      const empty = await admin.agent
        .get('/api/v1/admin/analytics/dashboard')
        .query({ from: '2020-01-01', to: '2020-01-01' })
        .expect(200);
      expect(empty.body).toMatchObject({
        metrics: {
          totalOrders: 0,
          salesOrders: 0,
          grossRevenue: '0.00',
          netRevenue: '0.00',
          averageOrderValue: '0.00',
        },
      });
    } finally {
      await db.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [
        [...ids, ...outsideIds],
      ]);
      await db.query('DELETE FROM users WHERE id=$1', [userId]);
    }
  });
});
