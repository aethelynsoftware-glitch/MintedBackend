ALTER TABLE "order_items"
    ADD CONSTRAINT "order_items_total_price_check"
        CHECK ("total_price" = "unit_price" * "quantity");
