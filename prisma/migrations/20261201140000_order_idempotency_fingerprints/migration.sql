-- Reject reuse of an Idempotency-Key with a different payload or cart.
-- Both digests are SHA-256 hex; the request digest includes buyer scope, cart id,
-- effective contact email, shipping address, payment method and notes. The cart
-- digest includes the original sorted variant/quantity/price snapshot.
ALTER TABLE "orders"
    ADD COLUMN "idempotency_fingerprint" CHAR(64),
    ADD COLUMN "idempotency_cart_fingerprint" CHAR(64);

ALTER TABLE "orders"
    DROP CONSTRAINT "orders_idempotency_pair_check";

ALTER TABLE "orders"
    ADD CONSTRAINT "orders_idempotency_pair_check"
        CHECK (
            (
                "idempotency_scope" IS NULL
                AND "idempotency_key" IS NULL
                AND "idempotency_fingerprint" IS NULL
                AND "idempotency_cart_fingerprint" IS NULL
            )
            OR (
                "idempotency_scope" IS NOT NULL
                AND "idempotency_key" IS NOT NULL
                AND "idempotency_fingerprint" IS NOT NULL
                AND "idempotency_cart_fingerprint" IS NOT NULL
            )
        ),
    ADD CONSTRAINT "orders_idempotency_fingerprint_format_check"
        CHECK (
            "idempotency_fingerprint" IS NULL
            OR "idempotency_fingerprint" ~ '^[0-9a-f]{64}$'
        ),
    ADD CONSTRAINT "orders_idempotency_cart_fingerprint_format_check"
        CHECK (
            "idempotency_cart_fingerprint" IS NULL
            OR "idempotency_cart_fingerprint" ~ '^[0-9a-f]{64}$'
        );
