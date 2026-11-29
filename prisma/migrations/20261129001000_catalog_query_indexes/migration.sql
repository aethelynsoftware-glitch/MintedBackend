CREATE INDEX "products_status_price_id_idx"
  ON "products"("status", "price", "id");

CREATE INDEX "product_variants_product_id_color_name_idx"
  ON "product_variants"("product_id", "color_name");
