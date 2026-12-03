import { Prisma } from '../generated/prisma/client';

// Explicitly opt-in: these records represent a fictional store, never real sales.
export async function seedDemoHistory(
  tx: Prisma.TransactionClient,
): Promise<void> {
  const [db] = await tx.$queryRaw<
    Array<{ name: string }>
  >`SELECT current_database() AS name`;
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV !== 'development' ||
    db?.name !== 'minted' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.port !== '55432'
  ) {
    throw new Error(
      'Demo history requires NODE_ENV=development and the local minted database.',
    );
  }
  const client = await tx.user.findFirst({
    where: { email: 'cliente@minted.demo', role: 'CUSTOMER' },
  });
  if (!client)
    throw new Error('Create cliente@minted.demo before seeding demo history.');
  const products = await tx.product.findMany({
    where: { status: 'ACTIVE' },
    include: { variants: { orderBy: { sku: 'asc' }, take: 1 } },
    orderBy: { sku: 'asc' },
  });
  if (products.length < 10)
    throw new Error('Demo history requires at least ten products.');
  const states = [
    'PENDING',
    'PROCESSING',
    'SHIPPED',
    'DELIVERED',
    'CANCELLED',
    'DELIVERED',
    'PROCESSING',
    'SHIPPED',
    'DELIVERED',
    'PENDING',
  ] as const;
  for (const [i, status] of states.entries()) {
    const product = products[i]!;
    const variant = product.variants[0];
    if (!variant) throw new Error(`Product ${product.sku} has no variant`);
    const orderNumber = `ORD-2026-${String(i + 1).padStart(4, '0')}`;
    const existing = await tx.order.findUnique({
      where: { orderNumber },
      select: { notes: true },
    });
    if (existing) {
      if (existing.notes !== 'DEMO: pedido ficticio')
        throw new Error(
          `Order number ${orderNumber} already belongs to another order`,
        );
      continue;
    }
    const createdAt = new Date(Date.now() - (i * 3 + 1) * 86400000);
    const price = product.price;
    const shipping = new Prisma.Decimal(9.99);
    const total = price.add(shipping);
    await tx.order.create({
      data: {
        orderNumber,
        userId: i % 3 === 0 ? null : client.id,
        customerName: i % 3 === 0 ? 'Invitado Demo' : 'Cliente Demo',
        customerEmail:
          i % 3 === 0 ? `invitado${i + 1}@minted.example` : client.email,
        subtotal: price,
        shippingCost: shipping,
        discountAmount: 0,
        total,
        paymentStatus:
          status === 'PENDING' || status === 'CANCELLED' ? 'PENDING' : 'PAID',
        paymentMethod: 'CREDIT_CARD',
        fulfillmentStatus: status,
        shippingAddressSnapshot: 'Dirección de demostración, La Paz, BO',
        trackingCode:
          status === 'SHIPPED' || status === 'DELIVERED'
            ? `DEMO-TRACK-${i + 1}`
            : null,
        notes: 'DEMO: pedido ficticio',
        createdAt,
        items: {
          create: {
            productVariantId: variant.id,
            productName: product.name,
            size: variant.size,
            color: variant.colorName,
            unitPrice: price,
            quantity: 1,
            totalPrice: price,
          },
        },
      },
    });
  }
  const counter = await tx.orderCounter.findUnique({ where: { year: 2026 } });
  if (!counter)
    await tx.orderCounter.create({ data: { year: 2026, lastValue: 10 } });
  else if (counter.lastValue < 10)
    await tx.orderCounter.update({
      where: { year: 2026 },
      data: { lastValue: 10 },
    });
  for (const [i, product] of products.slice(0, 6).entries()) {
    await tx.review.upsert({
      where: { userId_productId: { userId: client.id, productId: product.id } },
      update: {},
      create: {
        userId: client.id,
        productId: product.id,
        rating: i % 3 === 0 ? 4 : 5,
        title: 'Reseña de demostración',
        comment:
          'Contenido de ejemplo para mostrar la experiencia de la tienda.',
        isVerifiedPurchase: false,
      },
    });
  }
}
