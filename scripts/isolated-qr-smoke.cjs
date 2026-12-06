// Invoked inside the harness-owned Docker network; the destination is not configurable.
const base = 'http://127.0.0.1:3000';
const fail = (phase) => { throw new Error(phase); };

async function main() {
  const database = new URL(process.env.DATABASE_URL || 'invalid:');
  if (process.env.NODE_ENV !== 'test' || process.env.MINTED_ISOLATED_QR_HARNESS !== 'true'
      || database.hostname !== '127.0.0.1' || database.port !== '5432'
      || !/^\/minted_qr_[a-f0-9]{16}$/.test(database.pathname)) fail('harness');
  let response = await fetch(`${base}/api/v1/auth/csrf`);
  const csrfCookies = response.headers.getSetCookie();
  const csrf = await response.json();
  if (response.status !== 200 || !csrfCookies.some((c) => /;\s*secure/i.test(c))) fail('csrf');
  let cookies = csrfCookies.map((c) => c.split(';')[0]).join('; ');
  const headers = { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf.csrfToken };
  response = await fetch(`${base}/api/v1/cart/items`, {
    method: 'POST', headers,
    body: JSON.stringify({ variantId: 'b2822001-5fd3-4de7-9400-62866bf2f303', quantity: 1 }),
  });
  const cartCookies = response.headers.getSetCookie();
  if (response.status !== 200 || !cartCookies.some((c) => /;\s*secure/i.test(c) && /;\s*httponly/i.test(c))) fail('cart');
  cookies += `; ${cartCookies.map((c) => c.split(';')[0]).join('; ')}`;
  headers.cookie = cookies;
  headers['idempotency-key'] = 'isolated-qr-order-0001';
  const payload = {
    shippingAddress: { fullName: 'Fixture', email: 'fixture@example.test', addressLine1: 'Fixture', city: 'Fixture', postalCode: '12345', country: 'US' },
    paymentMethod: 'qr_banco_economico',
  };
  const createOrder = () => fetch(`${base}/api/v1/orders`, { method: 'POST', headers, body: JSON.stringify(payload) });
  response = await createOrder();
  if (response.status !== 201) fail('order');
  const created = await response.json();
  response = await createOrder();
  if (response.status !== 201) fail('replay');
  const replay = await response.json();
  if (!created.order?.qrPayment || !replay.idempotencyReplayed || replay.order.qrPayment?.qrId !== created.order.qrPayment.qrId) fail('qr or idempotency');
  const approve = (access) => fetch(`${base}/api/v1/payments/qr/mock-webhook`, {
    method: 'POST', headers: { ...headers, ...(access ? { 'x-order-access-token': access } : {}) },
    body: JSON.stringify({ qrId: created.order.qrPayment.qrId }),
  });
  if ((await approve()).status !== 404) fail('missing access');
  response = await approve(created.order.guestAccessToken);
  if (response.status !== 200 || (await response.json()).status !== 'PAID') fail('mock approval');
  console.log('Secure cookies, QR, idempotency and guarded mock approval passed.');
}

main().catch(() => { console.error('Isolated QR smoke failed.'); process.exitCode = 1; });
