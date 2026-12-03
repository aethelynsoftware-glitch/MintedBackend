import { requireValue } from './type-helpers';
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import { validateEnvironment } from '../src/config/env.validation';

interface ProductResponseItem {
  name: string;
  slug: string;
  price: string;
  compareAtPrice: string | null;
  badge: string | null;
  stock: number;
  image: string | null;
  imageHover: string | null;
}

interface ProductListResponse {
  data: ProductResponseItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

describe('Products catalog (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  let categoryId: string;
  let categoryCreated = false;
  let categoryWasActive: boolean | undefined;
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const categorySlug = 'camisetas';
  const fixtureId = randomUUID();
  const fixtureSkuPrefix = `E2E-CAT-${fixtureId.slice(0, 8)}`;
  const fixtureStyle = 'Casual';
  const mismatchStyle = 'Oversized';
  const unavailableStyle = 'Streetwear';

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error(
        'Product e2e tests require TEST_DATABASE_URL pointing to minted_test',
      );
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET ??=
      'product-e2e-secret-with-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';

    const databaseUrl = new URL(testDbUrl);
    databaseUrl.searchParams.delete('schema');
    pgClient = new Client({ connectionString: databaseUrl.toString() });
    await pgClient.connect();

    const existingCategory = await pgClient.query<{
      id: string;
      is_active: boolean;
    }>('SELECT id, is_active FROM categories WHERE slug = $1', [categorySlug]);
    if (existingCategory.rowCount) {
      categoryId = requireValue(existingCategory.rows[0]).id;
      categoryWasActive = requireValue(existingCategory.rows[0]).is_active;
      await pgClient.query(
        'UPDATE categories SET is_active = true WHERE id = $1',
        [categoryId],
      );
    } else {
      categoryId = randomUUID();
      await pgClient.query(
        `INSERT INTO categories (id, name, slug, updated_at)
         VALUES ($1, $2, $3, now())`,
        [categoryId, `E2E Camisetas ${fixtureId}`, categorySlug],
      );
      categoryCreated = true;
    }

    for (let index = 0; index < 16; index += 1) {
      const productId = randomUUID();
      const sku = `${fixtureSkuPrefix}-${index}`;
      const status =
        index < 14 ? 'ACTIVE' : index === 14 ? 'DRAFT' : 'ARCHIVED';
      const price = ((index + 1) * 10).toFixed(2);
      const size = index % 2 === 0 ? 'M' : 'L';
      const color = index % 2 === 0 ? 'Negro' : 'Menta';

      await pgClient.query(
        `INSERT INTO products (
           id, category_id, sku, name, slug, description, price,
           compare_at_price, badge, status, style, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, 'Nuevo', $9, $10, now() + ($11 * interval '1 second'), now()
         )`,
        [
          productId,
          categoryId,
          sku,
          `E2E catalog product ${index}`,
          `${fixtureSkuPrefix.toLowerCase()}-${index}`,
          'Product created for the PostgreSQL catalog e2e suite.',
          price,
          (index + 2) * 10,
          status,
          fixtureStyle,
          index,
        ],
      );

      await pgClient.query(
        `INSERT INTO product_images
           (id, product_id, url, alt_text, display_order, is_hover)
         VALUES
           ($1, $2, $3, $4, 0, false),
           ($5, $2, $6, $4, 1, true)`,
        [
          randomUUID(),
          productId,
          `https://example.test/${fixtureId}/${index}/main.jpg`,
          `Catalog fixture ${index}`,
          randomUUID(),
          `https://example.test/${fixtureId}/${index}/hover.jpg`,
        ],
      );
      if (index === 1) {
        await pgClient.query(
          'DELETE FROM product_images WHERE product_id = $1 AND is_hover = true',
          [productId],
        );
      }

      await pgClient.query(
        `INSERT INTO product_variants
           (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
         VALUES ($1, $2, $3, $4, $5, '#000000', $6, now())`,
        [randomUUID(), productId, `${sku}-V1`, size, color, 3 + index],
      );
      if (index === 0) {
        await pgClient.query(
          `INSERT INTO product_variants
             (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
           VALUES ($1, $2, $3, 'L', 'Menta', '#A8D5BA', 4, now())`,
          [randomUUID(), productId, `${sku}-V2`],
        );
      }
    }

    const mismatchProductId = randomUUID();
    const mismatchSku = `${fixtureSkuPrefix}-mismatch`;
    await pgClient.query(
      `INSERT INTO products
         (id, category_id, sku, name, slug, description, price, status, style, updated_at)
       VALUES ($1, $2, $3, 'Mismatched variants', $4, 'Catalog fixture', 175.00, 'ACTIVE', $5, now())`,
      [
        mismatchProductId,
        categoryId,
        mismatchSku,
        `${fixtureSkuPrefix.toLowerCase()}-mismatch`,
        mismatchStyle,
      ],
    );
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES
         ($1, $2, $3, 'M', 'Rojo', '#FF0000', 6, now()),
         ($4, $2, $5, 'L', 'Negro', '#000000', 4, now())`,
      [
        randomUUID(),
        mismatchProductId,
        `${mismatchSku}-M-ROJO`,
        randomUUID(),
        `${mismatchSku}-L-NEGRO`,
      ],
    );

    const unavailableProductId = randomUUID();
    const unavailableSku = `${fixtureSkuPrefix}-unavailable`;
    await pgClient.query(
      `INSERT INTO products
         (id, category_id, sku, name, slug, description, price, status, style, updated_at)
       VALUES ($1, $2, $3, 'Unavailable size', $4, 'Catalog fixture', 176.00, 'ACTIVE', $5, now())`,
      [
        unavailableProductId,
        categoryId,
        unavailableSku,
        `${fixtureSkuPrefix.toLowerCase()}-unavailable`,
        unavailableStyle,
      ],
    );
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES ($1, $2, $3, 'M', 'Negro', '#000000', 0, now())`,
      [randomUUID(), unavailableProductId, `${unavailableSku}-M-NEGRO`],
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
      await pgClient.query('DELETE FROM products WHERE sku LIKE $1', [
        `${fixtureSkuPrefix}-%`,
      ]);
      if (categoryCreated) {
        await pgClient.query('DELETE FROM categories WHERE id = $1', [
          categoryId,
        ]);
      } else if (categoryWasActive !== undefined) {
        await pgClient.query(
          'UPDATE categories SET is_active = $1 WHERE id = $2',
          [categoryWasActive, categoryId],
        );
      }
      await pgClient.end();
    }
  });

  it('paginates only active products and returns images and consolidated stock', async () => {
    const firstPage = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        style: fixtureStyle,
        page: 1,
        limit: 12,
        sort: 'price-asc',
      })
      .expect(200);
    const firstPageBody = firstPage.body as ProductListResponse;
    expect(firstPageBody.meta).toEqual({
      page: 1,
      limit: 12,
      total: 14,
      totalPages: 2,
    });
    expect(firstPageBody.data).toHaveLength(12);
    expect(firstPageBody.data[0]).toMatchObject({
      name: 'E2E catalog product 0',
      slug: `${fixtureSkuPrefix.toLowerCase()}-0`,
      price: '10.00',
      compareAtPrice: '20.00',
      badge: 'Nuevo',
      stock: 7,
      image: `https://example.test/${fixtureId}/0/main.jpg`,
      imageHover: `https://example.test/${fixtureId}/0/hover.jpg`,
    });
    expect(requireValue(firstPageBody.data[1]).imageHover).toBeNull();

    const secondPage = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        style: fixtureStyle,
        page: 2,
        limit: 12,
        sort: 'price-asc',
      })
      .expect(200);
    const secondPageBody = secondPage.body as ProductListResponse;
    expect(secondPageBody.meta).toEqual({
      page: 2,
      limit: 12,
      total: 14,
      totalPages: 2,
    });
    expect(secondPageBody.data).toHaveLength(2);
    expect(
      [...firstPageBody.data, ...secondPageBody.data].some(
        (product) =>
          product.name.includes('product 14') ||
          product.name.includes('product 15'),
      ),
    ).toBe(false);
  });

  it('combines category, decimal price, normalized size, color, and style filters', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        minPrice: 10,
        maxPrice: 40,
        sizes: 'm,l',
        colors: 'negro,menta',
        style: fixtureStyle,
        sort: 'price-asc',
      })
      .expect(200);
    const body = response.body as ProductListResponse;

    expect(body.meta.total).toBe(4);
    expect(body.data.map((product) => product.price)).toEqual([
      '10.00',
      '20.00',
      '30.00',
      '40.00',
    ]);
  });

  it('requires size and color to match one in-stock variant', async () => {
    const mismatched = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        style: mismatchStyle,
        sizes: 'M',
        colors: 'Negro',
      })
      .expect(200);
    expect((mismatched.body as ProductListResponse).meta.total).toBe(0);

    const unavailable = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        style: unavailableStyle,
        sizes: 'M',
        colors: 'Negro',
      })
      .expect(200);
    expect((unavailable.body as ProductListResponse).meta.total).toBe(0);
  });

  it('excludes inactive categories and returns an empty list for unknown categories', async () => {
    await pgClient.query(
      'UPDATE categories SET is_active = false WHERE id = $1',
      [categoryId],
    );
    try {
      const inactive = await request(app.getHttpServer())
        .get('/api/v1/products')
        .query({ category: categorySlug, style: fixtureStyle })
        .expect(200);
      expect((inactive.body as ProductListResponse).meta.total).toBe(0);
    } finally {
      await pgClient.query(
        'UPDATE categories SET is_active = true WHERE id = $1',
        [categoryId],
      );
    }

    const missing = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ category: `unknown-${fixtureId}` })
      .expect(200);
    expect(missing.body).toEqual({
      data: [],
      meta: { page: 1, limit: 12, total: 0, totalPages: 0 },
    });
  });

  it('sets short public cache headers and rejects blank styles', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ limit: 1 })
      .expect(200);
    expect(response.headers['cache-control']).toBe('public, max-age=30');

    await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ style: '   ' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ style: '%' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ style: '_asual' })
      .expect(400);

    const lowercaseStyle = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ category: categorySlug, style: 'casual', limit: 1 })
      .expect(200);
    expect((lowercaseStyle.body as ProductListResponse).meta.total).toBe(14);

    const wildcardColor = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ category: categorySlug, style: fixtureStyle, colors: '%' })
      .expect(200);
    expect((wildcardColor.body as ProductListResponse).meta.total).toBe(0);
  });

  it('supports price-desc and newest ordering with deterministic tie breakers', async () => {
    const newest = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({ category: categorySlug, style: fixtureStyle, sort: 'newest' })
      .expect(200);
    expect(
      requireValue((newest.body as ProductListResponse).data[0]).name,
    ).toBe('E2E catalog product 13');

    const mostExpensive = await request(app.getHttpServer())
      .get('/api/v1/products')
      .query({
        category: categorySlug,
        style: fixtureStyle,
        sort: 'price-desc',
      })
      .expect(200);
    expect(
      requireValue((mostExpensive.body as ProductListResponse).data[0]).price,
    ).toBe('140.00');
  });

  it.each([
    ['limit above maximum', { limit: 49 }],
    ['page below minimum', { page: 0 }],
    ['fractional page', { page: 1.5 }],
    ['unsupported sort', { sort: 'random' }],
    ['inverted price range', { minPrice: 50, maxPrice: 10 }],
    ['size outside category rules', { category: categorySlug, sizes: '39' }],
    ['too many sizes', { sizes: 'XS,S,M,L,XL,39,40,41,42,43,XXL' }],
  ])('returns 400 for %s', async (_caseName, query) => {
    await request(app.getHttpServer())
      .get('/api/v1/products')
      .query(query)
      .expect(400);
  });

  it('is covered by the global throttler', async () => {
    const forwardedIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    for (let requestNumber = 0; requestNumber < 100; requestNumber += 1) {
      await request(app.getHttpServer())
        .get('/health')
        .set('X-Forwarded-For', forwardedIp)
        .expect(200);
    }

    await request(app.getHttpServer())
      .get('/health')
      .set('X-Forwarded-For', forwardedIp)
      .expect(429);
  });
});
