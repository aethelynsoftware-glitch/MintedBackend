import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { configureApplication } from '../src/app.setup';
import { validateEnvironment } from '../src/config/env.validation';

type ProductStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

interface ProductFixture {
  id: string;
  slug: string;
}

interface ProductDetailResponse {
  id: string;
  name: string;
  slug: string;
  description: string;
  price: string;
  compareAtPrice: string | null;
  badge: string | null;
  style: string | null;
  rating: string;
  reviewsCount: number;
  category: { id: string; name: string; slug: string };
  images: Array<{
    id: string;
    url: string;
    altText: string | null;
    displayOrder: number;
    isHover: boolean;
  }>;
  variants: Array<{
    size: string;
    colorName: string;
    colorHex: string;
    sku: string;
    stockQuantity: number;
  }>;
  related: Array<{
    name: string;
    slug: string;
    price: string;
    compareAtPrice: string | null;
    badge: string | null;
    stock: number;
    image: string | null;
    imageHover: string | null;
  }>;
}

describe('Product detail (real PostgreSQL e2e)', () => {
  let app: INestApplication<App>;
  let pgClient: Client;
  let jwtService: JwtService;
  let activeCategoryId: string;
  let isolatedCategoryId: string;
  let customerId: string;
  let adminId: string;
  let activeProduct: ProductFixture;
  let draftProduct: ProductFixture;
  let archivedProduct: ProductFixture;
  let isolatedProduct: ProductFixture;
  let relatedProducts: ProductFixture[];
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const fixtureId = randomUUID();
  const fixturePrefix = `E2E-DTL-${fixtureId.slice(0, 8)}`;
  const fixtureEmailPrefix = `product-detail-${fixtureId.slice(0, 8)}`;
  const productIds: string[] = [];

  beforeAll(async () => {
    if (!testDbUrl || new URL(testDbUrl).pathname.slice(1) !== 'minted_test') {
      throw new Error(
        'Product detail e2e tests require TEST_DATABASE_URL pointing to minted_test',
      );
    }
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET ??=
      'product-detail-e2e-secret-with-at-least-thirty-two-characters';
    process.env.CORS_ORIGIN ??= 'http://localhost:5173';

    const databaseUrl = new URL(testDbUrl);
    databaseUrl.searchParams.delete('schema');
    pgClient = new Client({ connectionString: databaseUrl.toString() });
    await pgClient.connect();

    activeCategoryId = randomUUID();
    isolatedCategoryId = randomUUID();
    await pgClient.query(
      `INSERT INTO categories (id, name, slug, updated_at)
       VALUES ($1, $2, $3, now()), ($4, $5, $6, now())`,
      [
        activeCategoryId,
        `${fixturePrefix} active`,
        `${fixturePrefix.toLowerCase()}-active`,
        isolatedCategoryId,
        `${fixturePrefix} isolated`,
        `${fixturePrefix.toLowerCase()}-isolated`,
      ],
    );

    customerId = randomUUID();
    adminId = randomUUID();
    await pgClient.query(
      `INSERT INTO users
         (id, email, password_hash, first_name, last_name, role, updated_at)
       VALUES
         ($1, $2, 'unused-test-hash', 'E2E', 'Customer', 'CUSTOMER', now()),
         ($3, $4, 'unused-test-hash', 'E2E', 'Admin', 'ADMIN', now())`,
      [
        customerId,
        `${fixtureEmailPrefix}-customer@example.test`,
        adminId,
        `${fixtureEmailPrefix}-admin@example.test`,
      ],
    );

    async function createProduct(
      label: string,
      categoryId: string,
      status: ProductStatus,
      createdOffset: number,
    ): Promise<ProductFixture> {
      const id = randomUUID();
      const slug = `${fixturePrefix.toLowerCase()}-${label}`;
      const sku = `${fixturePrefix}-${label}`;
      productIds.push(id);
      await pgClient.query(
        `INSERT INTO products
           (id, category_id, sku, name, slug, description, price,
            compare_at_price, badge, status, style, created_at, updated_at)
         VALUES
           ($1, $2, $3, $4, $5, $6, '45.00', '60.00', 'Nuevo', $7,
            'minimal', now() + ($8 * interval '1 second'), now())`,
        [
          id,
          categoryId,
          sku,
          `${fixturePrefix} ${label}`,
          slug,
          'Descripción de prueba de algodón orgánico.',
          status,
          createdOffset,
        ],
      );
      return { id, slug };
    }

    activeProduct = await createProduct(
      'active',
      activeCategoryId,
      'ACTIVE',
      0,
    );
    draftProduct = await createProduct('draft', activeCategoryId, 'DRAFT', 0);
    archivedProduct = await createProduct(
      'archived',
      activeCategoryId,
      'ARCHIVED',
      0,
    );
    isolatedProduct = await createProduct(
      'isolated',
      isolatedCategoryId,
      'ACTIVE',
      0,
    );
    relatedProducts = [];
    for (let index = 1; index <= 5; index += 1) {
      relatedProducts.push(
        await createProduct(
          `related-${index}`,
          activeCategoryId,
          'ACTIVE',
          index,
        ),
      );
    }

    await pgClient.query(
      `INSERT INTO product_images
         (id, product_id, url, alt_text, display_order, is_hover)
       VALUES
         ($1, $2, 'https://example.test/third.jpg', 'Third', 2, false),
         ($3, $2, 'https://example.test/hover.jpg', 'Hover', 1, true),
         ($4, $2, 'https://example.test/main.jpg', 'Main', 0, false)`,
      [randomUUID(), activeProduct.id, randomUUID(), randomUUID()],
    );
    await pgClient.query(
      `INSERT INTO product_variants
         (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES
         ($1, $2, $3, 'L', 'Negro', '#000000', 4, now()),
         ($4, $2, $5, 'M', 'Menta', '#A8D5BA', 3, now()),
         ($6, $2, $7, 'S', 'Blanco', '#FFFFFF', 2, now()),
         ($8, $2, $9, 'M', 'Negro', '#000000', 0, now())`,
      [
        randomUUID(),
        activeProduct.id,
        `${fixturePrefix}-V-L-NEGRO`,
        randomUUID(),
        `${fixturePrefix}-V-M-MENTA`,
        randomUUID(),
        `${fixturePrefix}-V-S-BLANCO`,
        randomUUID(),
        `${fixturePrefix}-V-M-NEGRO`,
      ],
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApplication(app, validateEnvironment(process.env));
    await app.init();
    jwtService = app.get(JwtService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (pgClient) {
      if (productIds.length) {
        await pgClient.query(
          'DELETE FROM products WHERE id = ANY($1::uuid[])',
          [productIds],
        );
      }
      if (customerId && adminId) {
        await pgClient.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
          [customerId, adminId],
        ]);
      }
      if (activeCategoryId && isolatedCategoryId) {
        await pgClient.query(
          'DELETE FROM categories WHERE id = ANY($1::uuid[])',
          [[activeCategoryId, isolatedCategoryId]],
        );
      }
      await pgClient.end();
    }
  });

  async function accessCookie(
    userId: string,
    roleClaim: 'CUSTOMER' | 'ADMIN',
    expiresIn?: string,
  ): Promise<string> {
    const email = `${fixtureEmailPrefix}-${roleClaim.toLowerCase()}@example.test`;
    const token = await jwtService.signAsync(
      { userId, email, role: roleClaim, familyId: randomUUID() },
      expiresIn ? { expiresIn } : undefined,
    );
    return `minted_access=${token}`;
  }

  it('returns product details by slug and UUID with ordered images and variants', async () => {
    const bySlug = await request(app.getHttpServer())
      .get(`/api/v1/products/${activeProduct.slug}`)
      .expect(200);
    expect(bySlug.headers['cache-control']).toBe('public, max-age=30');
    expect(bySlug.headers.vary).toBeUndefined();
    const slugBody = bySlug.body as ProductDetailResponse;
    expect(slugBody).toMatchObject({
      id: activeProduct.id,
      name: `${fixturePrefix} active`,
      slug: activeProduct.slug,
      description: 'Descripción de prueba de algodón orgánico.',
      price: '45.00',
      compareAtPrice: '60.00',
      badge: 'Nuevo',
      category: { id: activeCategoryId },
    });
    expect(slugBody.images.map(({ displayOrder }) => displayOrder)).toEqual([
      0, 1, 2,
    ]);
    expect(slugBody.images.map(({ url }) => url)).toEqual([
      'https://example.test/main.jpg',
      'https://example.test/hover.jpg',
      'https://example.test/third.jpg',
    ]);
    expect(
      slugBody.variants.map(({ size, colorName, stockQuantity }) => [
        size,
        colorName,
        stockQuantity,
      ]),
    ).toEqual([
      ['S', 'Blanco', 2],
      ['M', 'Menta', 3],
      ['M', 'Negro', 0],
      ['L', 'Negro', 4],
    ]);
    expect(
      slugBody.variants.every(({ sku }) => sku.startsWith(fixturePrefix)),
    ).toBe(true);

    const byUuid = await request(app.getHttpServer())
      .get(`/api/v1/products/${activeProduct.id}`)
      .expect(200);
    expect((byUuid.body as ProductDetailResponse).id).toBe(activeProduct.id);
  });

  it('hides draft and archived products from anonymous and customer requests', async () => {
    const missing = await request(app.getHttpServer())
      .get(`/api/v1/products/${fixturePrefix.toLowerCase()}-missing`)
      .expect(404);
    const customerCookie = await accessCookie(customerId, 'ADMIN');

    for (const product of [draftProduct, archivedProduct]) {
      const anonymous = await request(app.getHttpServer())
        .get(`/api/v1/products/${product.slug}`)
        .expect(404);
      const customer = await request(app.getHttpServer())
        .get(`/api/v1/products/${product.slug}`)
        .set('Cookie', customerCookie)
        .expect(404);

      expect(anonymous.body).toEqual(missing.body);
      expect(anonymous.headers['cache-control']).toBe('public, max-age=30');
      expect(customer.body).toEqual(missing.body);
      expect(customer.headers['cache-control']).toBe('private, no-store');
      expect(customer.headers.vary).toBe('Cookie');
    }
  });

  it('allows the current database admin to view draft and archived products', async () => {
    const adminCookie = await accessCookie(adminId, 'CUSTOMER');

    for (const product of [draftProduct, archivedProduct]) {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/products/${product.id}`)
        .set('Cookie', adminCookie)
        .expect(200);
      expect((response.body as ProductDetailResponse).id).toBe(product.id);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.headers.vary).toBe('Cookie');
    }
  });

  it.each([
    ['expired', async () => accessCookie(customerId, 'CUSTOMER', '-1s')],
    ['invalid', () => 'minted_access=not-a-valid-jwt'],
  ])(
    'treats an %s access token as anonymous on this public route',
    async (_label, getCookie) => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/products/${activeProduct.slug}`)
        .set('Cookie', await getCookie())
        .expect(200);
      expect((response.body as ProductDetailResponse).id).toBe(
        activeProduct.id,
      );
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.headers.vary).toBe('Cookie');
    },
  );

  it('marks Authorization-header requests as private even without a session cookie', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/products/${activeProduct.slug}`)
      .set('Authorization', 'Bearer not-used-by-optional-auth')
      .expect(200);
    expect((response.body as ProductDetailResponse).id).toBe(activeProduct.id);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers.vary).toBe('Cookie, Authorization');
  });

  it('returns up to four deterministic active related products or an empty list', async () => {
    const relatedResponse = await request(app.getHttpServer())
      .get(`/api/v1/products/${activeProduct.slug}`)
      .expect(200);
    const related = (relatedResponse.body as ProductDetailResponse).related;
    expect(related).toHaveLength(4);
    expect(related.map(({ slug }) => slug)).toEqual(
      relatedProducts
        .slice(1)
        .reverse()
        .map(({ slug }) => slug),
    );
    expect(related.some(({ slug }) => slug === activeProduct.slug)).toBe(false);

    const isolatedResponse = await request(app.getHttpServer())
      .get(`/api/v1/products/${isolatedProduct.slug}`)
      .expect(200);
    expect((isolatedResponse.body as ProductDetailResponse).related).toEqual(
      [],
    );
  });

  it('treats a validly signed token for a missing user as anonymous', async () => {
    const token = await jwtService.signAsync({
      userId: randomUUID(),
      email: `${fixtureEmailPrefix}-deleted@example.test`,
      role: 'ADMIN',
      familyId: randomUUID(),
    });
    const response = await request(app.getHttpServer())
      .get(`/api/v1/products/${activeProduct.slug}`)
      .set('Cookie', `minted_access=${token}`)
      .expect(200);
    expect((response.body as ProductDetailResponse).id).toBe(activeProduct.id);
  });

  it.each(['!!!', 'has spaces', `${'a'.repeat(181)}`])(
    'rejects invalid product identifiers before lookup: %s',
    async (identifier) => {
      await request(app.getHttpServer())
        .get(`/api/v1/products/${encodeURIComponent(identifier)}`)
        .expect(400);
    },
  );
});
