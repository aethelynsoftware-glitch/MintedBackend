-- DropIndex
DROP INDEX "users_email_key";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "stock_deducted_at" TIMESTAMPTZ(3),
ADD COLUMN     "stock_released_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" VARCHAR(80),
    "full_name" VARCHAR(201) NOT NULL,
    "phone" VARCHAR(32),
    "address_line_1" VARCHAR(255) NOT NULL,
    "address_line_2" VARCHAR(255),
    "city" VARCHAR(120) NOT NULL,
    "state" VARCHAR(120),
    "postal_code" VARCHAR(32) NOT NULL,
    "country" VARCHAR(2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carts" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "session_id" VARCHAR(128),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "title" VARCHAR(160),
    "comment" TEXT NOT NULL,
    "is_verified_purchase" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wishlists" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wishlists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "newsletter_subscribers" (
    "id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "subscribed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "newsletter_subscribers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "store_name" VARCHAR(120) NOT NULL DEFAULT 'MINTED',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "free_shipping_threshold" DECIMAL(10,2) NOT NULL DEFAULT 100,
    "standard_shipping_rate" DECIMAL(10,2) NOT NULL DEFAULT 9.99,
    "support_email" VARCHAR(320),
    "banner_message" TEXT,
    "enable_discounts" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "provider_event_id" VARCHAR(255) NOT NULL,
    "event_type" VARCHAR(120) NOT NULL,
    "payload" JSONB NOT NULL,
    "order_id" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_counters" (
    "year" INTEGER NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "order_counters_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE INDEX "addresses_user_id_idx" ON "addresses"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_user_id_key" ON "carts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_session_id_key" ON "carts"("session_id");

-- CreateIndex
CREATE INDEX "cart_items_product_variant_id_idx" ON "cart_items"("product_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "cart_items_cart_id_product_variant_id_key" ON "cart_items"("cart_id", "product_variant_id");

-- CreateIndex
CREATE INDEX "reviews_product_id_created_at_idx" ON "reviews"("product_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_user_id_product_id_key" ON "reviews"("user_id", "product_id");

-- CreateIndex
CREATE INDEX "wishlists_product_id_idx" ON "wishlists"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "wishlists_user_id_product_id_key" ON "wishlists"("user_id", "product_id");

-- CreateIndex
CREATE INDEX "payment_events_order_id_received_at_idx" ON "payment_events"("order_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_events_provider_provider_event_id_key" ON "payment_events"("provider", "provider_event_id");

-- CreateIndex
CREATE INDEX "orders_customer_email_idx" ON "orders"("customer_email");

-- CreateIndex
CREATE INDEX "product_variants_size_idx" ON "product_variants"("size");

-- CreateIndex
CREATE INDEX "product_variants_color_name_idx" ON "product_variants"("color_name");

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Case-insensitive email uniqueness; email writers must also normalize to lowercase.
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));
CREATE UNIQUE INDEX "newsletter_subscribers_email_lower_key"
    ON "newsletter_subscribers" (lower("email"));

-- Values that must remain valid even when writes bypass application services.
ALTER TABLE "products"
    ADD CONSTRAINT "products_price_nonnegative_check" CHECK ("price" >= 0),
    ADD CONSTRAINT "products_compare_at_price_check"
        CHECK ("compare_at_price" IS NULL OR "compare_at_price" >= "price"),
    ADD CONSTRAINT "products_rating_cache_check"
        CHECK ("rating_cache" >= 0 AND "rating_cache" <= 5);

ALTER TABLE "product_variants"
    ADD CONSTRAINT "product_variants_stock_nonnegative_check"
        CHECK ("stock_quantity" >= 0);

ALTER TABLE "order_items"
    ADD CONSTRAINT "order_items_quantity_positive_check" CHECK ("quantity" > 0);

ALTER TABLE "cart_items"
    ADD CONSTRAINT "cart_items_quantity_positive_check" CHECK ("quantity" > 0);

ALTER TABLE "orders"
    ADD CONSTRAINT "orders_amounts_nonnegative_check"
        CHECK (
            "subtotal" >= 0
            AND "shipping_cost" >= 0
            AND "discount_amount" >= 0
            AND "total" >= 0
        ),
    ADD CONSTRAINT "orders_total_calculation_check"
        CHECK ("total" = "subtotal" + "shipping_cost" - "discount_amount"),
    ADD CONSTRAINT "orders_payment_fulfillment_state_check"
        CHECK (
            ("fulfillment_status" = 'PENDING' AND "payment_status" = 'PENDING')
            OR (
                "fulfillment_status" IN ('PROCESSING', 'SHIPPED', 'DELIVERED')
                AND "payment_status" = 'PAID'
            )
            OR (
                "fulfillment_status" = 'CANCELLED'
                AND "payment_status" IN ('PENDING', 'FAILED', 'REFUNDED')
            )
        ),
    ADD CONSTRAINT "orders_stock_release_requires_deduction_check"
        CHECK ("stock_released_at" IS NULL OR "stock_deducted_at" IS NOT NULL),
    ADD CONSTRAINT "orders_stock_release_time_check"
        CHECK (
            "stock_released_at" IS NULL
            OR "stock_released_at" >= "stock_deducted_at"
        ),
    ADD CONSTRAINT "orders_released_stock_requires_cancellation_check"
        CHECK ("stock_released_at" IS NULL OR "fulfillment_status" = 'CANCELLED');

ALTER TABLE "reviews"
    ADD CONSTRAINT "reviews_rating_range_check" CHECK ("rating" BETWEEN 1 AND 5);

ALTER TABLE "carts"
    ADD CONSTRAINT "carts_owner_or_guest_session_check"
        CHECK (
            (
                "user_id" IS NOT NULL
                AND "session_id" IS NULL
                AND "expires_at" IS NULL
            )
            OR (
                "user_id" IS NULL
                AND "session_id" IS NOT NULL
                AND "expires_at" IS NOT NULL
            )
        );

ALTER TABLE "store_settings"
    ADD CONSTRAINT "store_settings_singleton_check" CHECK ("id" = 1),
    ADD CONSTRAINT "store_settings_shipping_amounts_check"
        CHECK ("free_shipping_threshold" >= 0 AND "standard_shipping_rate" >= 0);

ALTER TABLE "order_counters"
    ADD CONSTRAINT "order_counters_year_range_check" CHECK ("year" BETWEEN 2000 AND 9999),
    ADD CONSTRAINT "order_counters_value_range_check" CHECK ("last_value" BETWEEN 0 AND 9999);

INSERT INTO "store_settings" ("id", "updated_at") VALUES (1, now());
