import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
    app = module.createNestApplication();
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
    const csrf = await agent.get('/api/v1/auth/csrf').expect(200);
    const csrfToken = (csrf.body as { csrfToken: string }).csrfToken;
    const logged = await agent
      .post('/api/v1/auth/login')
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
});
