ALTER TABLE "order_items"
    ALTER COLUMN "size" TYPE VARCHAR(16) USING "size"::text;

ALTER TABLE "product_variants"
    ALTER COLUMN "size" TYPE VARCHAR(16) USING "size"::text;

DROP TYPE "product_size";

ALTER TABLE "order_items"
    ADD CONSTRAINT "order_items_size_format_check"
        CHECK ("size" ~ '^[A-Za-z0-9./-]{1,16}$');

ALTER TABLE "product_variants"
    ADD CONSTRAINT "product_variants_size_format_check"
        CHECK ("size" ~ '^[A-Za-z0-9./-]{1,16}$');
