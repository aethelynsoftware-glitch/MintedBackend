ALTER TABLE "orders" ADD COLUMN "stripe_refund_id" VARCHAR(255), ADD COLUMN "stripe_refund_started_at" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "orders_stripe_refund_id_key" ON "orders"("stripe_refund_id");
