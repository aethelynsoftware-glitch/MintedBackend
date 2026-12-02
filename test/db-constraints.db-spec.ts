import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

describe('PostgreSQL CHECK constraints', () => {
  const connectionString = process.env.TEST_DATABASE_URL;
  let client: Client;
  let categoryId: string;
  let productId: string;
  let variantId: string;
  let orderId: string;

  beforeAll(async () => {
    if (!connectionString) {
      throw new Error(
        'TEST_DATABASE_URL is required for database integration tests',
      );
    }

    const databaseName = new URL(connectionString).pathname.slice(1);
    if (databaseName !== 'minted_test') {
      throw new Error(
        `Database integration tests require minted_test, got ${databaseName}`,
      );
    }

    client = new Client({ connectionString });
    await client.connect();
  });

  beforeEach(async () => {
    await client.query('BEGIN');
    categoryId = randomUUID();
    productId = randomUUID();
    variantId = randomUUID();
    orderId = randomUUID();

    await client.query(
      'INSERT INTO categories (id, name, slug, updated_at) VALUES ($1, $2, $3, now())',
      [
        categoryId,
        `constraint-test-${categoryId}`,
        `constraint-test-${categoryId}`,
      ],
    );
    await client.query(
      `INSERT INTO products
        (id, category_id, sku, name, slug, description, price, updated_at)
       VALUES ($1, $2, $3, 'Constraint test', $4, 'test', 10, now())`,
      [productId, categoryId, `product-${productId}`, `product-${productId}`],
    );
    await client.query(
      `INSERT INTO product_variants
        (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES ($1, $2, $3, 'M', 'Black', '#000000', 5, now())`,
      [variantId, productId, `variant-${variantId}`],
    );
    await client.query(
      `INSERT INTO orders
        (id, order_number, customer_name, customer_email, subtotal, shipping_cost,
         discount_amount, total, payment_status, fulfillment_status,
         shipping_address_snapshot, updated_at)
       VALUES ($1, $2, 'Constraint Test', $3, 10, 0, 0, 10,
         'PENDING', 'PENDING', 'test snapshot', now())`,
      [
        orderId,
        `ORD-2099-${orderId.slice(0, 4)}`,
        `test-${orderId}@example.test`,
      ],
    );
  });

  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  afterAll(async () => {
    if (client) {
      await client.end();
    }
  });

  async function expectCheckViolation(query: string, values: unknown[]) {
    await client.query('SAVEPOINT check_probe');

    try {
      await client.query(query, values);
      throw new Error(
        'Expected the database CHECK constraint to reject the row',
      );
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT check_probe');

      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== '23514'
      ) {
        throw error;
      }
    }
  }

  it.each(['[]', '{"materials":1}', '{"other":"x"}', '{"care":null}'])(
    'rejects invalid product specifications %s',
    async (json) => {
      await expectCheckViolation(
        'UPDATE products SET specifications=$2::jsonb WHERE id=$1',
        [productId, json],
      );
    },
  );

  it('rejects oversized product specification values', async () => {
    await expectCheckViolation(
      'UPDATE products SET specifications=$2::jsonb WHERE id=$1',
      [productId, JSON.stringify({ materials: 'x'.repeat(2001) })],
    );
  });

  it('rejects negative stock', async () => {
    await expectCheckViolation(
      `UPDATE product_variants
       SET stock_quantity = -1
       WHERE id = $1`,
      [variantId],
    );
  });

  it('rejects sizes outside the database format', async () => {
    await expectCheckViolation(
      `UPDATE product_variants
       SET size = 'EU 39'
       WHERE id = $1`,
      [variantId],
    );
  });

  it('rejects the invalid PENDING/FAILED order state pair', async () => {
    await expectCheckViolation(
      `UPDATE orders
       SET payment_status = 'FAILED'
       WHERE id = $1`,
      [orderId],
    );
  });

  it('permits refund pending only on a cancelled order', async () => {
    await expectCheckViolation(
      "UPDATE orders SET payment_status = 'REFUND_PENDING' WHERE id = $1",
      [orderId],
    );
    await client.query(
      "UPDATE orders SET fulfillment_status = 'CANCELLED', payment_status = 'REFUND_PENDING' WHERE id = $1",
      [orderId],
    );
    const row = await client.query<{ payment_status: string }>(
      'SELECT payment_status FROM orders WHERE id = $1',
      [orderId],
    );
    expect(row.rows[0]!.payment_status).toBe('REFUND_PENDING');
  });

  it('rejects a half-populated idempotency key pair', async () => {
    await expectCheckViolation(
      `UPDATE orders
       SET idempotency_key = 'half-key-123'
       WHERE id = $1`,
      [orderId],
    );
  });

  it('rejects guest access hashes that are not lowercase SHA-256 hex', async () => {
    await expectCheckViolation(
      `UPDATE orders
       SET guest_access_token_hash = 'not-a-valid-hash'
       WHERE id = $1`,
      [orderId],
    );
  });

  it('rejects order item totals that do not match quantity times unit price', async () => {
    await expectCheckViolation(
      `INSERT INTO order_items
        (id, order_id, product_variant_id, product_name, size, color,
         unit_price, quantity, total_price)
       VALUES ($1, $2, $3, 'Constraint test', 'M', 'Black', 10, 2, 19)`,
      [randomUUID(), orderId, variantId],
    );
  });
});
