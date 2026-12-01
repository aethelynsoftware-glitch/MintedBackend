-- Keep checkout idempotency and guest access rows internally consistent even
-- when inserts bypass the application service.
ALTER TABLE "orders"
    ADD CONSTRAINT "orders_idempotency_pair_check"
        CHECK (
            ("idempotency_scope" IS NULL) = ("idempotency_key" IS NULL)
        ),
    ADD CONSTRAINT "orders_guest_access_hash_format_check"
        CHECK (
            "guest_access_token_hash" IS NULL
            OR "guest_access_token_hash" ~ '^[0-9a-f]{64}$'
        );
