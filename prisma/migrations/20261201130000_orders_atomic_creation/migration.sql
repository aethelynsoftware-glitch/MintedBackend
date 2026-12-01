-- Checkout idempotency, guest order access and transactional mail outbox.
-- guest_access_token_hash stores only SHA-256 of the 256-bit secret returned once
-- to the guest. idempotency_scope is "user:<uuid>" or "guest:<session hash>", so
-- the same client key can be reused safely by different buyers.
ALTER TABLE "orders"
    ADD COLUMN "guest_access_token_hash" CHAR(64),
    ADD COLUMN "idempotency_key" VARCHAR(128),
    ADD COLUMN "idempotency_scope" VARCHAR(160),
    ADD COLUMN "notes" TEXT;

-- CreateTable
CREATE TABLE "mail_outbox" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "template" VARCHAR(80) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "mail_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mail_outbox_processed_at_created_at_idx" ON "mail_outbox"("processed_at", "created_at");

-- CreateIndex
CREATE INDEX "mail_outbox_order_id_idx" ON "mail_outbox"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_guest_access_token_hash_key" ON "orders"("guest_access_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "orders_idempotency_scope_idempotency_key_key" ON "orders"("idempotency_scope", "idempotency_key");

-- AddForeignKey
ALTER TABLE "mail_outbox" ADD CONSTRAINT "mail_outbox_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
