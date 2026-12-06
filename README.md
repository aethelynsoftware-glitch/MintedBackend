# MINTED Backend

NestJS and TypeScript API for the MINTED e-commerce platform. PostgreSQL is
managed with Prisma.

## Requirements and local setup

- Node.js 22.12 or newer, or 24 or newer
- npm
- Docker with the Compose plugin

```bash
npm install
cp .env.example .env
# Define JWT_SECRET, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env.
docker compose up -d --wait
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
```

El entorno local usa PostgreSQL en `127.0.0.1:55432`. Configura
`POSTGRES_PORT` y `DATABASE_URL` con el mismo puerto. `GET /health` responde
`200` si PostgreSQL contesta `SELECT 1` y `503` si la consulta falla.

## Validation and tests

```bash
npm run build
npm run lint
npm run typecheck
npm test -- --runInBand
npm run test:e2e -- --runInBand
TEST_DATABASE_URL='postgresql://minted:minted_dev_only@127.0.0.1:55432/minted_test?schema=public' npm run test:db:integration
```

The PostgreSQL integration tests require a separate `minted_test` database with
all migrations applied. They roll each fixture transaction back so test data
is cleaned after every case.

## Schema and order invariants

The Prisma schema is in `prisma/schema.prisma`. Use `npm run db:generate` after
changing it. Create and apply local migrations with
`npm run db:migrate -- --name <migration-name>`; deploy recorded migrations with
`npm run db:migrate:deploy`.

## Seed data

Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env` before seeding. Both
are required; the seed rejects passwords shorter than 12 characters. The seed
upserts categories by slug, products by slug, variants by SKU, and images by
product/order, so it can be run repeatedly without creating duplicates.

```bash
npm run db:seed
```

For the local demo only, after registering `cliente@minted.demo`, opt in to
fictional orders and reviews with `npm run db:seed -- --demo-history`. This
requires development mode and the local `minted` database on `127.0.0.1:55432`.
These records are examples, not real sales or verified customer reviews. The
command preserves existing demo orders when repeated and refuses conflicting
order numbers. It does not reserve inventory for fictional orders.

Para producción, `npm run db:seed:prod` crea el administrador inicial, las
categorías y la configuración de tienda. Conserva los administradores y la
configuración existentes. Los productos se cargan por separado desde Admin.

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm seed
```

Admin password hashes use Argon2id with `memoryCost: 19456` KiB (`19 MiB`),
`timeCost: 2`, `parallelism: 1`, and `hashLength: 32` bytes. The reusable
implementation is `src/security/password-hasher.ts`; the same function is
used for registration and login rehashing. Never commit admin credentials or
use demo credentials outside local development.

## Authentication

Set `JWT_SECRET` to a random secret of at least 32 characters and configure
`CORS_ORIGIN` as the exact frontend origin for the environment. The API rejects
missing secrets and wildcard or path-bearing origins. For local setup, create a
secret with `openssl rand -base64 32`.

The authentication routes are `/api/v1/auth/register`, `/login`, `/refresh`,
`/logout`, and `/me`. Fetch `/api/v1/auth/csrf` before state-changing requests;
send the returned token in `X-CSRF-Token` and retain the `minted_csrf` cookie.
Production uses credentialed CORS for the configured origin and `SameSite=Lax`
with `Secure` cookies. Access cookies expire in 15 minutes;
refresh cookies expire in 7 days and are rotated. Refresh tokens are stored
only as SHA-256 hashes in `refresh_tokens`, with expiry, revocation, and
replacement linkage. Access-token claims include `userId`, `email`, and `role`.
Passwords must be 12–128 characters and are hashed with Argon2id.
Refresh-token reuse revokes only the matching token family, not the user's
other sessions. Clients should serialize refresh calls; a short configurable
grace window handles legitimate concurrent requests that present the same
recently rotated token.

Refresh token rotation has a configurable 10-second grace window
(`REFRESH_TOKEN_GRACE_SECONDS`, range 0–60). A replay of a just-rotated token
returns HTTP 401 with code `refresh_in_progress` and does not revoke the family.
Outside that window, reuse revokes all active tokens in that family. The
`refresh_tokens.expires_at` index supports periodic purging of expired token
rows; schedule cleanup with the deployment's database maintenance job.

Every route is protected by the global `JwtAuthGuard` unless explicitly marked
`@Public()`. `RolesGuard` enforces `@Roles(UserRole.ADMIN)` using the user's
current role from PostgreSQL, not the role claim in the access token; role
changes therefore take effect on the next request. The authenticated principal
uses the database user ID (`request.user.id`) when resolving user-owned data.
Access tokens expire after 15 minutes. A signed access token has no independent
revocation record and remains cryptographically valid until expiry; protected
requests also check that the user exists and use the current database role.
Every state-changing admin route is protected by the global `CsrfGuard`.

The following backend concerns are intentionally deferred: generic registration
responses after email delivery is implemented; revoking all sessions after a
password change; and persisted size `sort_order`.

## Catálogo público

`GET /api/v1/products` is public and supports `category` (slug), `minPrice`,
`maxPrice`, comma-separated `sizes` and `colors`, `style`, `sort`, `page`, and
`limit`. Sorting is limited to `price-asc`, `price-desc`, and `newest`; page
defaults to 1 and limit to 12 (maximum 48). Results include active products
only, with stock summed across all variants and the primary/hover image URLs.
Product filters use PostgreSQL relation existence checks; page stock totals are
loaded in one grouped query, not one query per product.

Sizes are trimmed, uppercased, and checked against category-specific allowed
lists in the service (for example, camisetas XS–XL and footwear 39–43). `style`
is trimmed and matched case-insensitively against the closed set `Casual`,
`Oversized`, `Streetwear`, and `Formal minimal`; unknown values, including `%`
and `_`, return 400 instead of reaching SQL. `colors` uses an exact
`LOWER(color_name) IN (LOWER($n))` comparison, so `%` and `_` are literal
characters and not `ILIKE` wildcards. Money fields are serialized as
decimal strings with two fractional digits, for example `"45.00"`; the
frontend must keep prices as strings for monetary calculations rather than
relying on JavaScript floating-point values. HU-003 does not require text
search, so text search remains deferred rather than using an unindexed
substring query.
When filtering by size, at least one matching variant must have
`stock_quantity > 0`; if both size and color are supplied, both conditions must
match that same available variant. Color names compare case-insensitively.
Inactive categories are excluded; an unknown category slug returns the normal
empty paginated response rather than a 404. The endpoint sends
`Cache-Control: public, max-age=30`.
The partial expression index
`product_variants_available_size_color_product_idx` supports the combined
available-size and case-insensitive color filter. On a PostgreSQL benchmark
with 20,000 products and 100,000 variants, it reduced that plan's execution
time from 10.4 ms to 6.2 ms.

`GET /api/v1/products/:slugOrId` supports a canonical UUID or a lowercase
hyphenated slug. `@OptionalAuth()` treats missing, invalid, and expired access
tokens as anonymous; a valid token resolves the user's current role from
PostgreSQL. Anonymous and customer requests receive the same 404 for missing,
draft, archived, or inactive-category products; admins can view draft and
archived products. Detail responses include all images in display order,
variants ordered by the category's configured size list, and up to four active
related products ordered by creation time and ID. Detail prices use the same
two-decimal string format as the catalog.

Detail responses are cached only for anonymous requests. The presence of a
`minted_access` cookie, a `minted_refresh` cookie, or an `Authorization` header
forces `Cache-Control: private, no-store` and `Vary: Cookie`
(`Vary: Cookie, Authorization` when an `Authorization` header is present), also
on 404 responses. An expired or invalid access cookie is still treated as
anonymous for authorization purposes, but its presence disables public caching.

Exact stock remains exposed in catalog and detail responses because HU-003 and
HU-004 explicitly require consolidated stock and stock per variant. Hiding it
behind `inStock`/`lowStock` flags would break those acceptance criteria and the
frontend contract planned for Commit 16, so no such replacement is made here.
If the business later chooses to hide inventory levels, the change must update
the HUs and the frontend together before Commit 16; the low-stock threshold
already defined for HU-011 is `stock_quantity <= 5`.

The Prisma-generated size/color filter was captured with `log: ['query']` and
replayed with bound parameters through `PREPARE ... AS` and
`EXPLAIN (ANALYZE, BUFFERS) EXECUTE` on a migrated temporary database with
20,000 products and 100,000 variants. Both the generated `COUNT` and page
queries use `Bitmap Index Scan on product_variants_available_size_color_product_idx`
with `Index Cond: (((size)::text = 'M'::text) AND (lower((color_name)::text) = 'negro'::text))`.
Execution time was 10.9 ms (`COUNT`) and 14.1 ms (page); without that partial
index the same plans took 74.0 ms and 73.9 ms. `prisma migrate diff` from both
the migrated database and the migration history to `prisma/schema.prisma`
produced an empty migration, so no new index migration is needed and no
functional or partial index is proposed for deletion.

Product detail returns `specifications`, a JSON object with optional string
fields `materials`, `care`, and `shipping` (maximum 2,000 characters each).
The database rejects unknown keys, non-string values and non-object values;
existing products default to `{}`. Admin product creation and update accept the
same object and replace the whole object on update. Demo seed descriptions are
examples from the frontend mock, not verified material or shipping claims.

The global CSRF guard requires a valid token on unsafe HTTP methods. Access
and CSRF cookies use `Path=/api/v1`; the refresh cookie uses
`Path=/api/v1/auth`. Session-bound CSRF cookies last seven days, matching the refresh lifetime;
pre-authentication CSRF cookies last 15 minutes. `GET /auth/csrf` also recovers
a family-bound token when a valid refresh cookie is present, even if the access
token expired. Access JWTs contain the signed
session `familyId`, which
binds authenticated mutation CSRF tokens without sending refresh cookies to
cart, orders or admin routes. Refresh and logout instead bind CSRF to the
presented refresh token's database family. Login/register accept a pre-auth
CSRF token or a token bound to the presented refresh family. On login, registration and refresh, the old broad-path refresh cookie is
cleared; logout clears both paths. Existing access tokens without `familyId`
are rejected until the client refreshes or signs in again.

### Contrato para la futura integración frontend

The frontend repository is unchanged. Use a same-origin `/api` proxy or
same-site subdomains and configure the exact `CORS_ORIGIN`; cross-site cookies
with `SameSite=Lax` are not a supported general solution. Send requests with
`credentials: 'include'`, obtain `GET /api/v1/auth/csrf` before login/register
or guest mutations, and submit its value as `X-CSRF-Token`. After login,
registration or refresh, use the replacement CSRF value from that response.
Serialize refresh calls and handle `refresh_in_progress`; do not place access,
refresh or guest order tokens in URLs or logs. Consume product detail
`specifications` as optional fields rather than hardcoded fabric/shipping text.
A guest order token is returned only on initial creation; a replay does not
reissue it, so the client must retain it securely for order reads.

## Carrito

`GET /api/v1/cart`, `GET /api/v1/cart/items/:itemId`,
`POST /api/v1/cart/items`, `PATCH /api/v1/cart/items/:itemId` and
`DELETE /api/v1/cart/items/:itemId` manage the cart; `DELETE /api/v1/cart`
empties it. An item owned by another user or guest session returns 404 for
read, update and delete. Every cart response sends
`Cache-Control: private, no-store` and `Vary: Cookie`. A guest obtains the
CSRF token from the public `GET /api/v1/auth/csrf`: that response sets the
`minted_csrf` cookie and returns `csrfToken`; the guest sends the same value in
the `X-CSRF-Token` header on every mutation. Both cookies are scoped to
`/api/v1`, so the cart cookie also reaches `/api/v1/auth/login` and
`/api/v1/auth/register`.

Authenticated carts are persisted with `user_id`. Guest carts use a
`cart_session_id` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` outside
development, path `/api/v1`, 30-day TTL); only its SHA-256 hash is stored in
`carts.session_id`, never the raw token. A valid guest cart is renewed in the
database on each request. Expired tokens are deleted opportunistically: an
expired token is removed when presented, and up to 100 expired guest carts are
deleted with `carts(expires_at)` before a new guest cart is created; no
background job is required. An unknown token clears the cookie. Successful
login or registration merges the guest cart into the user cart in one
transaction and clears the guest cookie, so a real browser sends the token to
both endpoints. `carts_user_or_session_check` enforces in PostgreSQL that
exactly one of `user_id` and `session_id` is non-null. Guest cart creation is
rate limited per client IP (`GUEST_CART_CREATE_LIMIT=10` in
`GUEST_CART_CREATE_WINDOW_SECONDS=60` by default, configurable without code
changes) in addition to the global throttler; IPv4 is keyed per address and
IPv6 per `/64` prefix. The counter is in-process, so a multi-replica
deployment should replace it with a shared store.

Cart line mutations lock the cart row in the same transaction as the write,
serializing them with checkout and cart merge. Adding or updating a line uses a
non-locking read for the initial error and a conditional
`INSERT ... ON CONFLICT ... DO UPDATE ... WHERE` for the write: the cart never
issues `FOR UPDATE` against `product_variants` and therefore never reserves stock. Concurrent adds of the same variant produce one line, and the
combined quantity is capped by `LEAST(CART_MAX_LINE_QUANTITY, stock_quantity)`;
a rejected add returns 400 rather than silently clamping the request. The
maximum per line is `CART_MAX_LINE_QUANTITY` (10 by default). Inventory is only
decremented atomically during checkout in Commit 9. Every read recomputes
price, stock, availability, shipping and totals from PostgreSQL in a single
joined query (`cart_items` → `product_variants` → `products` → `categories`
plus the `store_settings` row), so there is no N+1 and no cached price in the
cart. Merging several variants iterates them in `product_variant_id` order to
avoid deadlocks.

`subtotal` only includes available lines; `itemCount` is the sum of their
quantities. Free shipping applies when the available subtotal is at least
`free_shipping_threshold` (100.00 by default), otherwise the configured
`standard_shipping_rate` is charged. No HU defines a discount source or a
coupon rule, so `discount` is always returned as `"0.00"` and
`total = subtotal + shippingCost - discount`. The field is kept in the
contract for a future commit; no coupon logic is invented here. Money values
use two-decimal strings computed with `Prisma.Decimal` on the server.

Migrations `20261129060000_cart_expires_at_index` and
`20261129070000_cart_owner_check` add `carts(expires_at)` for opportunistic
purge and the mutually exclusive owner CHECK, without deleting any existing
functional or partial index.

## Órdenes

`GET /api/v1/orders/my-orders` requires an authenticated session and returns
only the current user's orders. It accepts `page` (default 1, maximum 100000)
and `limit` (default 20, maximum 100), ordered by creation time and ID
descending. The response contains `data` and `meta` (`page`, `limit`, `total`,
`totalPages`); both queries use a repeatable-read snapshot. History and order
detail expose `trackingCode` and immutable item snapshots. Responses are
private and non-cacheable. The existing `(user_id, created_at)` index supports
filtering and chronological retrieval; large offsets may still be expensive.


`POST /api/v1/orders` creates an order from the authenticated user's cart or
from the guest cart referenced by `cart_session_id`. The client sends only the
shipping address, payment method and optional notes: item ids, prices, totals,
`userId`, payment status and stock are never accepted from the request. The
route uses `@OptionalAuth()` plus CSRF; guests need the cart cookie and a
`shippingAddress.email`. Prices, lines, subtotal, shipping, discount and total
are read and recalculated from PostgreSQL with `Prisma.Decimal`.

Checkout runs in one transaction: it locks the cart row, then locks products
in ascending ID order and rereads cart data before validating active products
and categories. It allocates `ORD-YYYY-XXXX` through `order_counters`,
deducts each variant with `UPDATE ... WHERE stock_quantity >= quantity`, and
inserts the order plus immutable line snapshots. Lines are processed in
`product_variant_id` order to avoid crossed-cart deadlocks. Any failed
deduction rolls back the counter and all earlier deductions and returns
`400 Stock insuficiente`. Successful orders start at `PENDING/PENDING` and
record `stock_deducted_at`; the cart lines are deleted in the same transaction.

`Idempotency-Key` is optional, accepts 8–128 characters from
`[A-Za-z0-9._:-]`, and is scoped as `user:<uuid>` or
`guest:<sha256(cart cookie)>`. A replay returns the original order with
`idempotencyReplayed: true`, including when two retries run concurrently. The
order stores two SHA-256 digests: the canonical request (scope, cart id,
contact email, shipping address, payment method and notes) and the sorted cart
snapshot (variant, quantity, price). Reusing the key with a different payload
or a different cart returns `422` and never reuses the previous order. The
email confirmation is queued in `mail_outbox` after the transaction commits; an
outbox failure is logged and never rolls back or fails an order. A future
worker will deliver those rows with the configured provider.

Guests receive a one-time 256-bit `guestAccessToken` in the creation response.
Only its SHA-256 hash is stored (`guest_access_token_hash`); subsequent reads
use `GET /api/v1/orders/:orderNumber` with `X-Order-Access-Token`. Missing,
wrong or cross-user tokens return an identical 404, and both order routes send
`Cache-Control: private, no-store` with `Vary: Cookie, X-Order-Access-Token`.
The token is never written to application logs, error messages or error
responses. CORS allows `X-Order-Access-Token` and `Idempotency-Key` only for
`CORS_ORIGIN`; any other origin gets no `Access-Control-Allow-Origin` header.

The yearly sequence is `ORD-YYYY-XXXX` with `last_value` bounded to `9 999` by
`order_counters_value_range_check`. Allocating the next number at the limit
fails the transaction with `409 Conflict` and rolls back stock, the order and
the counter; the next calendar year starts from a fresh counter row. The
design intentionally stops rather than reusing or overflowing a number.

`OrderExpirationService.releaseExpiredOrder(orderId)` is the guarded release
path for unpaid orders older than `ORDER_PAYMENT_TIMEOUT_MINUTES` (30 by
default). Its conditional `UPDATE` flips `stock_released_at` only once while
the order is still `PENDING/PENDING`, then restores stock in the same
transaction; repeated calls return `false` without double-restoring stock.
`expireDueOrders(limit = 100)` is the batch entry point for a worker.

**The application does not start a scheduler.** The deployment must run a
worker or cron job that calls `expireDueOrders()` (or
`releaseExpiredOrder(orderId)`) from a Nest application context. Recommended
schedule: **every 60 seconds**, batch limit `100`; run it in one process or
accept that `releaseExpiredOrder` is idempotent if several replicas overlap.
Example worker body:

```ts
const app = await NestFactory.createApplicationContext(AppModule);
try {
  const expiration = app.get(OrderExpirationService);
  const released = await expiration.expireDueOrders(100);
  console.log(`released ${released} expired orders`);
} finally {
  await app.close();
}
```

Schedule it with cron, systemd timer, Kubernetes CronJob or the platform's job
runner, and alert if the pending backlog keeps growing. A missing worker means
abandoned orders keep their stock reserved indefinitely.

Migrations `20261201130000_orders_atomic_creation`,
`20261201131000_orders_idempotency_invariants` and
`20261201140000_order_idempotency_fingerprints` add idempotency, guest access,
notes, the mail outbox and the request/cart fingerprints, plus CHECKs for the
four idempotency columns and the lowercase SHA-256 guest hash format.

## Despliegue y cookies

No uses `SameSite=None` como solución general para frontend y API en dominios
registrables distintos: esas cookies son cookies de terceros y Safari y Chrome
pueden bloquearlas según sus políticas y configuración. La opción recomendada
es exponer frontend y API bajo el mismo origen, por ejemplo servir la API con
un proxy inverso en `/api`. Como alternativa, usa subdominios del mismo dominio
registrable (por ejemplo `shop.marca.example` y `api.marca.example`) con
`SameSite=Lax`.

Si Cloudflare está delante del frontend o del proxy `/api`, añade una regla de
**Bypass cache** para cualquier petición que envíe una cookie `minted_*` o
`cart_session_id=` (por ejemplo `Cookie` contenga `minted_access=`,
`minted_refresh=`, `minted_csrf=` o `cart_session_id=`). Esto evita que una
respuesta de detalle autenticada —marcada por la API como
`private, no-store`— sea reutilizada para anónimos por una capa intermedia. La
regla debe aplicar también a respuestas 404. No sustituye las cabeceras de la
API: ambas defensas son necesarias.

### Cadena de proxies y IP del limitador

`TRUST_PROXY_HOPS` fija cuántos saltos de `X-Forwarded-For` se consideran de
confianza; Express lo usa para `req.ip` y el carrito aplica el mismo recorte al
calcular la clave del limitador. **En producción la variable es obligatoria y
no tiene valor por defecto**: con la cadena documentada **Cloudflare → Traefik →
API** debe valer `2`. Con el valor por defecto 1 detrás de Traefik, el throttler
global y el límite de login agrupan a todos los usuarios en la misma IP.

`CLOUDFLARE_PROXY_CIDRS` es una lista separada por comas de rangos de
Cloudflare (por ejemplo `173.245.48.0/20,2606:4700::/32`; completa con la lista
oficial). `CF-Connecting-IP` solo se acepta cuando el par TCP inmediato está en
esa lista: con Cloudflare terminando directamente en la API es autoritativo e
impide que un cliente falsifique `X-Forwarded-For`. Con Traefik delante, el par
es Traefik, no Cloudflare: se ignora `CF-Connecting-IP` y se usa la cadena
`X-Forwarded-For` con los dos saltos configurados. Sin proxies propios,
`TRUST_PROXY_HOPS=0` usa directamente la IP del socket. Nunca dejes
`TRUST_PROXY_HOPS` mayor que el número real de proxies: permitiría spoofing.

Configura `CORS_ORIGIN` como el origen frontend exacto de cada instancia
(incluyendo esquema y puerto cuando corresponda), nunca `*`. `COOKIE_DOMAIN` es
opcional: omítelo para una cookie host-only o configura, por instancia, un
dominio compartido como `.marca.example` si frontend y API usan subdominios de
esa misma marca. No configures un dominio padre compartido entre clientes. La
configuración de cada tenant debe conservar su propio `CORS_ORIGIN`, `COOKIE_DOMAIN`
y secretos en su env file; un origen cruzado con dominio registrable distinto
debe usar proxy `/api` en el mismo origen.

The seed mirrors the apparel and sneaker products in the frontend mock catalog.
Badges map to the Prisma enum, and sizes are stored as strings. Variant stock is
distributed across sizes and colors; cargo trousers and the bomber include
zero-stock and low-stock variants. The seed also upserts the singleton store
settings with a `$100.00` free-shipping threshold and `$9.99` standard shipping.

PostgreSQL constraint integration tests require a migrated database:

```bash
createdb minted_test
DATABASE_URL='postgresql://minted:minted_dev_only@127.0.0.1:55432/minted_test?schema=public' npx prisma migrate deploy
TEST_DATABASE_URL='postgresql://minted:minted_dev_only@127.0.0.1:55432/minted_test?schema=public' npm run test:db:integration
```

The test runner refuses to connect unless the database name is exactly
`minted_test`. Each integration test opens a transaction and rolls it back,
including on CHECK violation, keeping the test database free of fixture data.

Product variant and order-item sizes use `VARCHAR(16)` with a database format
CHECK. The service validates allowed sizes by product category (for example
XS–XL for apparel and 39–43 for sneakers); the category-specific list is
business logic rather than a database enum.

The order state constraint permits only:

| Fulfillment status                   | Payment status                  |
| ------------------------------------ | ------------------------------- |
| `PENDING`                            | `PENDING`                       |
| `PROCESSING`, `SHIPPED`, `DELIVERED` | `PAID`                          |
| `CANCELLED`                          | `PENDING`, `FAILED`, `REFUND_PENDING`, `REFUNDED` |

`DELIVERED / REFUNDED` is invalid in this lifecycle; refunds after delivery
require an explicitly modeled return flow. A failed payment must atomically set
`CANCELLED / FAILED` and release stock. The database CHECK prevents invalid
final pairs, while the order/payment service must validate allowed transitions
and perform the status change, event recording, and stock release in one
transaction.

For webhook idempotency, insert `(provider, provider_event_id)` into
`payment_events` with `ON CONFLICT DO NOTHING`; if no row is returned, the event
was already accepted and its side effects must not run again. For a new event,
update the order, release stock if required, and set `processed_at` in the same
transaction.

Orders use `order_counters(year, last_value)`. Within the same transaction that
creates an order, allocate a number with:

```sql
INSERT INTO order_counters (year, last_value, updated_at)
VALUES ($1, 1, now())
ON CONFLICT (year)
DO UPDATE SET
    last_value = order_counters.last_value + 1,
    updated_at = now()
RETURNING last_value;
```

Format the result as `ORD-YYYY-XXXX`; the counter row and order insert must
commit or roll back together. The schema caps the counter at 9,999 per year.
`stock_deducted_at` records the successful reservation/deduction, and
`stock_released_at` is set in the same transaction that restores stock. Release
only when deduction exists and release is still null, making duplicate failure
or cancellation handling idempotent.

Email uniqueness is case-insensitive through unique indexes on `lower(email)`
for users and newsletter subscribers. Auth and newsletter services must trim
and lowercase email addresses before lookups and writes.

Database CHECK constraints also enforce nonnegative stock and product prices,
`compare_at_price >= price`, positive order/cart quantities, review ratings from
1 to 5, nonnegative order amounts,
`total = subtotal + shipping_cost - discount_amount`, and
`order_items.total_price = unit_price * quantity`. Keep the hand-written
constraints in the migration when changing the Prisma schema.

Products are archived by setting `status = ARCHIVED`; hard deletion of products
is prohibited. Cascades from products to variants/images combined with
`RESTRICT` on order items protect historical sales.

`store_settings` permits only the row with `id = 1`, and the migration inserts
that singleton. Commit 3 should upsert its demo/default values rather than
create another row.

## Tenant isolation

MINTED uses one API deployment and one PostgreSQL database per customer. There
is no `tenant_id`; each instance is isolated by its own deployment, database,
credentials, and Compose project. For each customer, create a separate env
file and change `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`,
`POSTGRES_PORT`, `DATABASE_URL`, and the API `PORT` as needed. Do not reuse
credentials. For an API container on the same Compose network, set
`DATABASE_URL` to use the database service name (`postgres:5432`); host-run
development uses `127.0.0.1:${POSTGRES_PORT}`.

Build the migration and production images once:

```bash
docker build --target migration -t minted-backend-migration .
docker build --target production -t minted-backend .
```

For each new local customer, configure a separate env file and project name.
Set `DATABASE_URL` to
`postgresql://<user>:<password>@postgres:5432/<db>?schema=public` for containers
on that Compose network, then run:

```bash
docker compose --env-file .env.customer-a -p minted-customer-a up -d --wait
docker run --rm --env-file .env.customer-a --network minted-customer-a_default minted-backend-migration
docker run -d --name minted-customer-a-api --restart unless-stopped \
  --env-file .env.customer-a --network minted-customer-a_default \
  -p 127.0.0.1:3101:3000 minted-backend
```

Use a unique host port for each API deployment. Repeat with a unique env file,
Compose project, database, and credentials for every customer.

## Docker images and Prisma CLI risk

Build the runtime image with `docker build --target production -t minted-backend .`.
It installs production dependencies without scripts, removes the optional Prisma
CLI that npm may auto-install as a peer, and asserts that the CLI is absent.
Build the migration image separately
with `docker build --target migration -t minted-backend-migration .`; that stage
contains the Prisma CLI and runs `prisma migrate deploy`.

Prisma CLI 7 pulls in `effect` through `@prisma/config`. The API's generated
Prisma client uses the PostgreSQL driver adapter and does not load `effect` at
runtime. `effect` is pinned to patched version `3.22.1` via npm overrides; keep
the override and audit Prisma CLI dependencies when upgrading. The production
image excludes the CLI, while the migration image intentionally includes it.
`@prisma/client` declares `prisma` as an optional peer, and npm can install that
development-only CLI even with `--omit=dev`. The production image explicitly
removes the CLI and fails its build if the executable remains.

## Planned schema and service commits

| Models / behavior                          | Schema commit | Service/API commit                          |
| ------------------------------------------ | ------------- | ------------------------------------------- |
| Addresses                                  | Commit B      | New Commit 18: customer profile/address API |
| Carts and cart items                       | Commit B      | Commit 8 (must precede cart endpoints)      |
| Reviews, wishlists, newsletter subscribers | Commit B      | New Commit 18                               |
| Store settings                             | Commit B      | Commit 15                                   |
| Payment events                             | Commit B      | Commit 10                                   |
| Order counters and stock markers           | Commit B      | Commit 9                                    |

Guest cart session IDs must be generated from at least 32 cryptographically
random bytes; `expires_at` supports cleanup. The seed commit initializes the
single `store_settings` row. Commit 4 must extend Zod environment validation to
require `JWT_SECRET` with at least 32 characters and no default value.

## Pago QR Banco Económico en la demo

Envía `paymentMethod: "qr_banco_economico"` al crear la orden. El backend
reserva inventario y adjunta `qrPayment` con un QR escaneable de simulación,
monto BOB, comercio, glosa y vencimiento. El total de la orden se conserva en
USD. `QR_MOCK_BOB_PER_USD` configura la tasa de demostración (7.00 por defecto)
y `QR_MOCK_TTL_MINUTES` la vigencia (20 minutos por defecto, de 15 a 30).

`POST /api/v1/payments/qr/mock-webhook` recibe `{ "qrId": "…" }`. Requiere
CSRF y la sesión del dueño o `X-Order-Access-Token` de invitado. Una aprobación
vigente registra la referencia bancaria simulada, deja el pedido `PROCESSING`
y el pago `PAID`. El vencimiento de un QR impago permite que `orders:expire`
libere la reserva, cancele el pedido y marque el pago `FAILED`. La simulación
está habilitada por defecto en desarrollo y se puede activar en pruebas con
`QR_MOCK_ENABLED=true`. `NODE_ENV=production` deshabilita la simulación.

Al cancelar un pedido ya pagado con QR demo, Admin registra un reembolso
simulado y devuelve el stock dentro de la misma transacción.

El punto de integración está en el proveedor QR de `src/payments/`. Para el
banco real, el adaptador debe emitir el QR bancario y entregar el identificador,
la imagen y el vencimiento. El endpoint bancario deberá verificar autenticidad,
monto, moneda y referencia antes de confirmar el pago de forma idempotente.
La emisión simulada es local y se ejecuta dentro de la transacción de checkout.
Para una emisión por red, usa una clave estable de idempotencia y contempla
la conciliación si el proveedor acepta la solicitud y se revierte la transacción.

## Stripe para pagos históricos

Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` only in instances
that need to reconcile existing Stripe transactions. New PaymentIntents
require explicit `STRIPE_LEGACY_ENABLED=true`.
`POST /api/v1/payments/create-intent` accepts an order UUID and requires the
owner session or the guest order token, plus CSRF protection. Amounts are
calculated from the persisted order in USD. An ambiguous creation attempt
without a saved PaymentIntent ID is blocked after 23 hours and requires manual
Stripe reconciliation, preventing a retry after Stripe can prune its idempotency
key. Monitor these cases and reconcile them before allowing another charge.
Register
`POST /api/v1/payments/webhook` for Stripe snapshot payment-intent events;
its Stripe signature is verified against the original request bytes.

A late successful payment on a cancelled order is marked `REFUND_PENDING`;
these late payments require operator review and do not automatically start a
refund. An administrator can request one through the cancellation endpoint. An external worker is still
required for expiration, and the Stripe webhook secret must be protected from
logs at the proxy and application layers.

## Administración de catálogo e inventario

`GET /api/v1/admin/orders` filtra en PostgreSQL por `status`, `paymentStatus`
y `paymentMethod`. `search` admite número de orden, cliente, correo o referencia
bancaria. El listado de pedidos y el de productos aceptan `page` y `limit` y
devuelven un total y el número de páginas en `meta`.

Solo `ADMIN` puede usar `/api/v1/admin/products` y
`/api/v1/admin/inventory/low-stock`; las mutaciones requieren CSRF vinculado a
la sesión. El listado acepta `categoryId`, `status` y `search` (subcadena
sin distinción de mayúsculas en nombre o SKU). Los índices trigram y de fecha
respaldan las consultas; patrones de menos de tres caracteres pueden seguir
requiriendo más trabajo en PostgreSQL. Las alertas listan todas las variantes
con stock de 0 a 5, incluidas variantes de productos archivados o borradores.

`POST /admin/products` crea el producto con sus variantes e imágenes en una
transacción. `PUT /admin/products/:id` edita sus datos e imágenes, y `DELETE`
archiva lógicamente. `POST /admin/products/:id/variants` añade una variante;
`PUT /admin/products/:id/variants/:variantId` la edita y el subrecurso
`/stock` permite fijar su stock. Los precios se envían como cadenas decimales
con hasta dos decimales. El stock especificado es absoluto, por lo que el
operador debe tomar en cuenta movimientos de inventario concurrentes.

## Despacho de correo y reembolsos

Ejecuta `npm run mail:dispatch` mediante un job externo periódico. Selecciona
hasta 10 mensajes pendientes con `FOR UPDATE SKIP LOCKED`. Configura SMTP TLS
implícito con `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y
`MAIL_FROM`; `MAIL_TRANSPORT=mock` solo se permite fuera de producción. Los
mensajes fallidos permanecen pendientes y el proceso devuelve código no cero.
La entrega es **al menos una vez**: si SMTP acepta y el proceso cae antes del
commit, el siguiente intento puede duplicar el mensaje. El Message-ID es estable,
pero SMTP no garantiza deduplicación. No hay scheduler interno.

Los reembolsos se solicitan con clave Stripe estable por orden. Una orden pagada
cancelada permanece `REFUND_PENDING` hasta confirmar el reembolso; si Stripe no
responde, repetir la solicitud antes de 23 horas usa la misma clave. Después de
ese plazo, una operación sin identificador requiere conciliación manual. Para
reembolsos pendientes es necesario registrar y procesar `refund.updated`.

Run `npm run payments:refunds` as a recurring external job to retry started
administrative refunds and reconcile known pending refund IDs. The worker uses
the same order lock and Stripe idempotency key as the API. Monitor failures and
manually reconcile attempts older than 23 hours without a saved Stripe refund
ID; do not start a new refund blindly. The application starts no scheduler.

## Dashboard administrativo

`GET /api/v1/admin/analytics/dashboard` requiere `ADMIN` y no se almacena en
caché. Admite `from` y `to` inclusivos (`YYYY-MM-DD`, ambos juntos, máximo 366
días) y `group=day|week`; por defecto usa el mes UTC hasta el día actual y
agrupación diaria. Las semanas comienzan el lunes UTC; una semana parcial se
etiqueta con la fecha de su lunes. Los intervalos SQL son `[from, to + 1 día)`.

Las métricas usan una cohorte de órdenes por `created_at`, y el estado actual
de cada orden al consultar. `grossRevenue` suma subtotal más envío antes de
descuentos de órdenes `PAID`, `REFUND_PENDING` y `REFUNDED`. `netRevenue` suma
el total posterior a descuentos de `PAID` y `REFUND_PENDING`, excluyendo
`REFUNDED`; `averageOrderValue` divide ese neto entre esas órdenes y redondea a
dos decimales. Los pagos pendientes de reembolso cuentan como no reembolsados
hasta que se confirmen. No se modelan reembolsos parciales ni fechas contables
de cobro/reembolso: estas métricas no son un libro contable histórico. Moneda:
USD, la moneda contable del catálogo y las órdenes. El monto de cada QR se
guarda también en BOB.

La respuesta incluye órdenes por estado, serie con periodos vacíos en cero,
clientes `CUSTOMER` creados en el periodo, variantes con stock ≤ 5 y cinco
órdenes recientes. Las consultas comparten una instantánea `REPEATABLE READ`;
`newCustomers` es un conteo de cuentas, no compradores únicos. La alerta de
stock es actual y no está restringida por el periodo. El índice de órdenes por
fecha y el índice de clientes por rol/fecha respaldan los filtros del periodo.

## Configuración y reset demo

`GET /api/v1/settings` expone las reglas comerciales sin caché;
`GET /api/v1/admin/settings` y `PUT /api/v1/admin/settings` requieren `ADMIN`,
y la actualización requiere además CSRF. Los importes se aceptan con hasta dos
decimales y se devuelven como cadenas de dos decimales. La moneda está limitada
a `USD`. `enableDiscounts` se guarda
como ajuste; no crea por sí solo reglas de cupones o descuentos.

`POST /api/v1/admin/demo/reset` requiere el cuerpo `{"confirm":"RESET_DEMO"}`,
rol `ADMIN` y CSRF. Está deshabilitado por defecto. Solo funciona con
`DEMO_RESET_ENABLED=true`, `NODE_ENV=development|test`, la base PostgreSQL real
llamada exactamente `minted_demo` o `minted_test`, y sin `STRIPE_SECRET_KEY` ni
`STRIPE_WEBHOOK_SECRET`. El nombre se verifica mediante `current_database()`.
El reset elimina órdenes, eventos, carritos, clientes y otros datos demo,
preserva administradores y sus sesiones, y restaura catálogo y ajustes desde el
seed backend; **no recrea las órdenes ni los clientes mock del frontend**. La
operación es transaccional y rechaza bloqueos ocupados con `NOWAIT`. Usa una
base de demostración aislada y no la conectes a una pasarela real.

## Runbook Coolify y Cloudflare Pages

1. En Coolify crea una aplicación por tienda con este repositorio y el target
   `production` del Dockerfile. El contenedor escucha en `3000`; provisiona
   PostgreSQL persistente separado por tienda, respaldos y restauración probada.
   Las migraciones se ejecutan antes del despliegue desde la imagen target
   `migration` con `npm run db:migrate:deploy` y `DATABASE_URL` de esa tienda;
   el runtime de producción no incluye Prisma CLI. No ejecutes seeds demo en
   producción.
2. Configura en el gestor de secretos de Coolify `DATABASE_URL`, `JWT_SECRET`,
   `CORS_ORIGIN` exacto,
   `MAIL_TRANSPORT`, `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
   `SMTP_PASSWORD`, `TRUST_PROXY_HOPS` y, solo si corresponde,
   `COOKIE_DOMAIN` y `CLOUDFLARE_PROXY_CIDRS`. Usa HTTPS y ajusta el número de
   saltos a la cadena real; `DEMO_RESET_ENABLED=false`. No publiques valores
   secretos en logs, imágenes ni variables `VITE_*`.
3. En Cloudflare Pages conecta el repositorio frontend, ejecuta `npm ci` y
   `npm run build` y publica `dist`. **Pages estático no crea el
   proxy `/api`:** configura explícitamente un proxy inverso de mismo origen
   que dirija `/api/*` a la API, preserve método, cuerpo crudo, query, cookies,
   cabeceras de firma y múltiples `Set-Cookie`, y aplique bypass de caché a la
   API. Verifica el enrutamiento real antes de poner la tienda en línea. El proxy
   de Vite solo afecta desarrollo local; `VITE_API_PROXY_TARGET` permite elegir
   su destino local y no configura el proxy de producción.
4. Usa `SameSite=Lax` y `Secure` sobre HTTPS; configura dominio host-only o
   compartido por tienda según el diseño de origen. Si hay cobros históricos de
   Stripe por conciliar, configura las claves de esa instancia y registra
   `/api/v1/payments/webhook` para sus eventos de pago y reembolso.
5. En Scheduled Tasks de la aplicación Coolify, selecciona el contenedor API
   en ejecución y programa los comandos siguientes. La frecuencia de correo y
   reembolsos es una recomendación operativa, ajustable según volumen:

   | Cron | Comando en el contenedor | Función |
   | --- | --- | --- |
   | `* * * * *` | `npm run mail:dispatch` | Despachar hasta 10 correos pendientes. |
   | `*/5 * * * *` | `npm run payments:refunds` | Conciliar reembolsos históricos de Stripe, cuando corresponda. |
   | `* * * * *` | `npm run orders:expire` | Liberar hasta 100 órdenes vencidas. |

   Coolify ejecuta cada comando en el contenedor elegido y usa la zona horaria
   del servidor. Verifica manualmente cada tarea en un entorno aislado y su
   historial; monitoriza fallos, órdenes pendientes y backlog. El correo SMTP
   es al menos una vez, no exactamente una vez. Si una ejecución cae después de
   la aceptación SMTP puede duplicarse. No reintentes ciegamente reembolsos
   ambiguos de más de 23 horas: concílialos con Stripe.
6. Antes de producción, valida en navegador el inicio de sesión, la renovación
   de cookies, CSRF, el carrito y el proxy. Verifica el checkout con la pasarela
   bancaria autorizada antes de habilitar cobros. Configura alertas y respaldos.

## Ejecutar con Docker Compose en producción

Define `POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN` y
`TRUST_PROXY_HOPS` en `.env.production`. En `DATABASE_URL` usa el host
`postgres:5432`. Configura `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` y
`SMTP_PASSWORD` para despacho real. Para el seed, define también
`SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` de al menos 16 caracteres.

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm seed
```

La API y los workers arrancan después de aplicar las migraciones. PostgreSQL
se mantiene en la red interna de Compose. La API se publica en loopback para
el proxy HTTPS, con `API_HOST_PORT=3000` por defecto. Los workers de expiración
y correo ejecutan sus lotes en bucle. La simulación QR queda desactivada.


## Render: imagen de arranque PaaS (propuesta para revisión)

`Dockerfile.render` incluye la CLI de Prisma, el esquema, las migraciones y el código compilado. Configura ese archivo como Dockerfile Path en Render; su entrada ejecuta `db:migrate:deploy`, `db:seed:prod` y `start:prod` en ese orden y un error detiene el proceso. La etapa final instala dependencias de ejecución con `npm ci --omit=dev`; Prisma es una dependencia explícita necesaria en ese contenedor. El target equivalente `paas` del Dockerfile principal permite pruebas locales; el target predeterminado `production` sigue sin CLI ni migraciones. No se ha verificado el despliegue en Render. Prisma serializa migraciones mediante bloqueo de base de datos y el seed usa bloqueo transaccional; no garantiza disponibilidad durante fallos de red o migraciones incompatibles. Evita despliegues simultáneos hasta probar el comportamiento en el proveedor.

El seed exige `NODE_ENV=production`, `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` (16–128 caracteres), además de las variables comunes de API. Crea el administrador inicial si falta, no rota su contraseña y rechaza una identidad ya registrada como cliente; crea ajustes y categorías ausentes, sin restaurar datos demo. El arranque requiere estas variables en cada reinicio. Protege los valores en el almacén de secretos del proveedor y verifica los respaldos antes de migrar.

### Límites de producción por resolver

`QR_MOCK_ENABLED=true` no habilita QR en producción: el proveedor rechaza la creación y la simulación. La prueba E2E prevista con QR mock requiere una decisión y controles explícitos o un entorno aislado; no modificar esta barrera como solución implícita. Stripe solo se usa para conciliación heredada.

Para reproducir la prueba QR autorizada, usa exclusivamente un PostgreSQL aislado llamado `minted_test`, sin datos reales ni conectividad a producción. Instala dependencias con `npm ci`, configura `DATABASE_URL` para esa base, ejecuta `npm run db:generate` y `npm run db:migrate:deploy`; después configura `TEST_DATABASE_URL` con la misma base y ejecuta `npm run test:e2e -- --runInBand orders-postgres.e2e-spec.ts -t QR`. El test establece `NODE_ENV=development` y `QR_MOCK_ENABLED=true`, crea sus propios productos y pedidos ficticios y modifica datos de la base de prueba; nunca apuntarlo a una base compartida o real. Cubre aprobación concurrente idempotente, acceso denegado sin token y vencimiento con devolución de inventario. Esto no verifica Pages ni un despliegue real; QA debe validar independientemente el entorno aislado, su acceso y limpieza segura.

El PR backend #2 propone además un entorno local desechable en `NODE_ENV=test`, con cookies `Secure`; su guía se encuentra en `docs/isolated-qr-local.md` dentro de ese PR y no forma parte de esta rama. El #2 no es un requisito técnico para el arranque PaaS del #1; ambos requieren revisión y no demuestran el runtime real de Pages ni el despliegue de producción.

El proceso web no programa tareas. `orders:expire` y `mail:dispatch` requieren un ejecutor periódico externo verificable; no se ha confirmado un scheduler gratuito en Render. Sin expiración se retrasa la liberación de inventario; sin correo los mensajes permanecen pendientes. La recomendación inicial es cada minuto, con supervisión de backlog, reintentos y solapamientos; validar bloqueos y capacidad del ejecutor antes de activarlo. El correo usa `FOR UPDATE SKIP LOCKED`, lotes de hasta 10 y entrega al menos una vez: puede duplicarse tras una caída. Sin SMTP válido el dispatcher falla sin marcar mensajes enviados; el mock no está permitido en producción.

Variables de configuración para verificar contra la topología real: `DATABASE_URL` PostgreSQL con TLS de Neon, `NODE_ENV=production`, `PORT` asignado por Render, `JWT_SECRET` de al menos 32 caracteres, `CORS_ORIGIN` exacto del frontend y `TRUST_PROXY_HOPS` explícito según los saltos comprobados. `COOKIE_DOMAIN` es opcional y omitido mantiene host-only; `QR_MOCK_ENABLED` es opcional y no activa producción. `MAIL_FROM`, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` y `SMTP_PORT` (por defecto 465, TLS implícito) son necesarios para enviar correos. `MAIL_TRANSPORT=mock` solo funciona fuera de producción. Las variables de seed pertenecen al entorno privado de arranque; `API_ORIGIN` pertenece a Pages y debe ser el origen exacto indicado en el plan. Las claves Stripe solo corresponden a conciliación heredada. No se han verificado conectividad Neon, saltos proxy, cookies ni CORS de producción.

Antes de abrir al público, verifica con datos ficticios y evidencia saneada: (1) que Pages ejecute la función y entregue cada `Set-Cookie` por separado, incluyendo atributos, para respuestas con y sin cookies; (2) que el navegador conserve sesión y CSRF, y que los headers de acceso a pedido e idempotencia y el cuerpo lleguen al backend sin permitir redirecciones; (3) que errores, timeout y respuestas autenticadas no se almacenen en caché; (4) que Cloudflare sustituya las cabeceras de IP aportadas por el cliente y que la cadena de saltos observada coincida con `TRUST_PROXY_HOPS`; (5) que Neon use TLS y el dominio, CORS y cookies coincidan con el dominio real de Pages. No registrar valores de cookies, tokens, IP ni credenciales.

Para el scheduler externo, identifica un servicio que pueda ejecutar los comandos de este mismo release con acceso privado a Neon, configure periodicidad y límite de concurrencia, registre resultados saneados y alerte por ejecuciones fallidas o atrasadas. Verifica reinicio, solapamiento, reintentos y backlog con datos aislados antes de depender de él; no se ha identificado ni activado aquí una opción gratuita. Documenta propietario, coste, frecuencia real y consecuencias de indisponibilidad antes del despliegue.
