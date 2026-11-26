const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

async function expectCheckViolation(client, label, query, values) {
  await client.query('SAVEPOINT constraint_probe');

  try {
    await client.query(query, values);
    throw new Error(`${label} unexpectedly passed its database constraint`);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT constraint_probe');

    if (error.code !== '23514') {
      throw error;
    }

    console.log(`${label}: rejected by CHECK constraint`);
  }
}

async function verifyConstraints() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL must be set to run database constraint checks',
    );
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query('BEGIN');

    const categoryId = randomUUID();
    const productId = randomUUID();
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
       VALUES ($1, $2, $3, $4, $5, 'constraint test', 10, now())`,
      [
        productId,
        categoryId,
        `test-${productId}`,
        'Constraint test',
        `test-${productId}`,
      ],
    );

    await expectCheckViolation(
      client,
      'Negative stock',
      `INSERT INTO product_variants
        (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
       VALUES ($1, $2, $3, 'XS', 'Black', '#000000', -1, now())`,
      [randomUUID(), productId, `variant-${randomUUID()}`],
    );

    await expectCheckViolation(
      client,
      'Invalid order state PENDING/FAILED',
      `INSERT INTO orders
        (id, order_number, customer_name, customer_email, subtotal, shipping_cost,
         discount_amount, total, payment_status, fulfillment_status,
         shipping_address_snapshot, updated_at)
       VALUES ($1, $2, 'Constraint Test', 'constraint@example.test', 10, 0, 0, 10,
         'FAILED', 'PENDING', 'test snapshot', now())`,
      [randomUUID(), `ORD-2099-${randomUUID().slice(0, 4)}`],
    );

    await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

verifyConstraints().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
