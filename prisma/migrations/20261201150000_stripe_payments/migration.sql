-- The new enum value is compared as text so the CHECK does not require using
-- a newly added enum value before the migration transaction commits.
ALTER TYPE "payment_status" ADD VALUE 'REFUND_PENDING';
ALTER TABLE "orders" ADD COLUMN "stripe_payment_intent_id" VARCHAR(255);
CREATE UNIQUE INDEX "orders_stripe_payment_intent_id_key" ON "orders"("stripe_payment_intent_id");
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_fulfillment_state_check";
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_fulfillment_state_check" CHECK (
  ("fulfillment_status" = 'PENDING' AND "payment_status" = 'PENDING') OR
  ("fulfillment_status" IN ('PROCESSING', 'SHIPPED', 'DELIVERED') AND "payment_status" = 'PAID') OR
  ("fulfillment_status" = 'CANCELLED' AND "payment_status"::text IN ('PENDING', 'FAILED', 'REFUNDED', 'REFUND_PENDING'))
);
