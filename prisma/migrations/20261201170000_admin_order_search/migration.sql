-- pg_trgm is installed by the earlier catalog index migration.
CREATE INDEX orders_admin_number_trgm_idx ON orders USING gin (order_number gin_trgm_ops);
CREATE INDEX orders_admin_name_trgm_idx ON orders USING gin (customer_name gin_trgm_ops);
CREATE INDEX orders_admin_email_trgm_idx ON orders USING gin (customer_email gin_trgm_ops);
CREATE INDEX orders_admin_created_id_idx ON orders (created_at DESC, id DESC);
