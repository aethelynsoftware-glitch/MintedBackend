-- Only the disposable local harness should execute this fixture.
BEGIN;
DO $$
BEGIN
  IF current_database() !~ '^minted_qr_[a-f0-9]{16}$' THEN
    RAISE EXCEPTION 'Fixture requires a harness-created database';
  END IF;
  IF EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM products)
     OR EXISTS (SELECT 1 FROM categories) OR EXISTS (SELECT 1 FROM orders)
     OR (SELECT count(*) FROM store_settings) <> 1
     OR NOT EXISTS (SELECT 1 FROM store_settings WHERE id = 1) THEN
    RAISE EXCEPTION 'Fixture requires an empty database';
  END IF;
END $$;
INSERT INTO categories (id, name, slug, updated_at)
VALUES ('b2822001-5fd3-4de7-9400-62866bf2f301', 'QR test', 'qr-test', now());
INSERT INTO products (id, category_id, sku, name, slug, description, price, updated_at)
VALUES ('b2822001-5fd3-4de7-9400-62866bf2f302', 'b2822001-5fd3-4de7-9400-62866bf2f301',
        'QR-TEST-PRODUCT', 'QR test product', 'qr-test-product', 'Synthetic test fixture', 10, now());
INSERT INTO product_variants (id, product_id, sku, size, color_name, color_hex, stock_quantity, updated_at)
VALUES ('b2822001-5fd3-4de7-9400-62866bf2f303', 'b2822001-5fd3-4de7-9400-62866bf2f302',
        'QR-TEST-VARIANT', 'M', 'Test', '#123456', 5, now());
COMMIT;
