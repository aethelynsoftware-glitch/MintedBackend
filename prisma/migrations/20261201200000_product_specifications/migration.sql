ALTER TABLE "products" ADD COLUMN "specifications" JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "products" ADD CONSTRAINT "products_specifications_shape_check" CHECK (
  jsonb_typeof("specifications") = 'object'
  AND ("specifications" - ARRAY['materials','care','shipping']::text[]) = '{}'::jsonb
  AND (NOT ("specifications" ? 'materials') OR (jsonb_typeof("specifications"->'materials') = 'string' AND length("specifications"->>'materials') <= 2000))
  AND (NOT ("specifications" ? 'care') OR (jsonb_typeof("specifications"->'care') = 'string' AND length("specifications"->>'care') <= 2000))
  AND (NOT ("specifications" ? 'shipping') OR (jsonb_typeof("specifications"->'shipping') = 'string' AND length("specifications"->>'shipping') <= 2000))
);
