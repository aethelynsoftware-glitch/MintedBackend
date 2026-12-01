-- Search is case-insensitive substring matching for product name and SKU.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX products_admin_name_trgm_idx ON products USING gin (name gin_trgm_ops);
CREATE INDEX products_admin_sku_trgm_idx ON products USING gin (sku gin_trgm_ops);
CREATE INDEX products_admin_created_id_idx ON products (created_at DESC, id DESC);
