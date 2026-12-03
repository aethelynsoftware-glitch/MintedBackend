ALTER TYPE "payment_method" ADD VALUE 'qr_banco_economico';

ALTER TABLE "orders"
  ADD COLUMN "qr_id" VARCHAR(255),
  ADD COLUMN "qr_provider" VARCHAR(40),
  ADD COLUMN "qr_amount" DECIMAL(14, 2),
  ADD COLUMN "qr_currency" CHAR(3),
  ADD COLUMN "qr_merchant" VARCHAR(160),
  ADD COLUMN "qr_image_data_url" TEXT,
  ADD COLUMN "qr_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN "qr_bank_reference" VARCHAR(128),
  ADD COLUMN "qr_paid_at" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "orders_qr_id_key" ON "orders"("qr_id");
CREATE UNIQUE INDEX "orders_qr_bank_reference_key" ON "orders"("qr_bank_reference");
CREATE INDEX "orders_qr_expires_at_idx" ON "orders"("qr_expires_at");

ALTER TABLE "orders" ADD CONSTRAINT "orders_qr_payment_check" CHECK (
  CASE WHEN "payment_method"::text = 'qr_banco_economico'
  THEN
    "qr_id" IS NOT NULL AND "qr_provider" IS NOT NULL
    AND "qr_amount" IS NOT NULL AND "qr_amount" > 0
    AND "qr_currency" IS NOT NULL AND "qr_merchant" IS NOT NULL
    AND "qr_image_data_url" IS NOT NULL AND "qr_expires_at" IS NOT NULL
    AND "stripe_payment_intent_id" IS NULL
    AND (
      ("payment_status"::text IN ('PAID', 'REFUND_PENDING', 'REFUNDED')
        AND "qr_bank_reference" IS NOT NULL AND "qr_paid_at" IS NOT NULL)
      OR
      ("payment_status"::text IN ('PENDING', 'FAILED')
        AND "qr_bank_reference" IS NULL AND "qr_paid_at" IS NULL)
    )
  ELSE
    "qr_id" IS NULL AND "qr_provider" IS NULL AND "qr_amount" IS NULL
    AND "qr_currency" IS NULL AND "qr_merchant" IS NULL
    AND "qr_image_data_url" IS NULL AND "qr_expires_at" IS NULL
    AND "qr_bank_reference" IS NULL AND "qr_paid_at" IS NULL
  END
);
