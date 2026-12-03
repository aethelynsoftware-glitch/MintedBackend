CREATE INDEX "orders_qr_bank_reference_trgm_idx" ON "orders" USING GIN ("qr_bank_reference" gin_trgm_ops);
