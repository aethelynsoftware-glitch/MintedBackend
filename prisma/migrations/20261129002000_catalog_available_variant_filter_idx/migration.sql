CREATE INDEX product_variants_available_size_color_product_idx
ON product_variants (size, lower(color_name), product_id)
WHERE stock_quantity > 0;
