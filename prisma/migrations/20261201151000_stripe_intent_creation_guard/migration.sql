-- Persist the first attempt time before contacting Stripe, so an ambiguous
-- outcome cannot be retried after Stripe's idempotency retention window.
ALTER TABLE "orders" ADD COLUMN "stripe_intent_started_at" TIMESTAMPTZ(3);
