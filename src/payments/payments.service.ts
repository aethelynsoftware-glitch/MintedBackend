import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { guestAccessTokenMatches } from '../orders/guest-access';

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  private stripe(): Stripe {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new ServiceUnavailableException('Pagos no configurados');
    return new Stripe(key);
  }

  async createIntent(
    orderId: string,
    userId: string | undefined,
    token: string | undefined,
  ) {
    const stripe = this.stripe();
    // Record an attempt before the network call. Stripe can prune idempotency
    // keys after 24 hours; never start a new ambiguous retry after 23 hours.
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE
      `;
      if (!rows.length) throw new NotFoundException('Orden no encontrada');
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
      });
      if (
        userId
          ? order.userId !== userId
          : order.userId !== null ||
            !guestAccessTokenMatches(token, order.guestAccessTokenHash)
      )
        throw new NotFoundException('Orden no encontrada');
      if (
        order.paymentStatus !== 'PENDING' ||
        order.fulfillmentStatus !== 'PENDING' ||
        !order.stockDeductedAt ||
        order.stockReleasedAt
      )
        throw new ConflictException('Orden no disponible para pago');
      if (!order.stripePaymentIntentId && !order.stripeIntentStartedAt)
        await tx.order.update({
          where: { id: orderId },
          data: { stripeIntentStartedAt: new Date() },
        });
    });
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id::text AS id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        if (!rows.length) throw new NotFoundException('Orden no encontrada');
        const order = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
        });
        if (
          userId
            ? order.userId !== userId
            : order.userId !== null ||
              !guestAccessTokenMatches(token, order.guestAccessTokenHash)
        )
          throw new NotFoundException('Orden no encontrada');
        if (
          order.paymentStatus !== 'PENDING' ||
          order.fulfillmentStatus !== 'PENDING' ||
          !order.stockDeductedAt ||
          order.stockReleasedAt
        )
          throw new ConflictException('Orden no disponible para pago');
        if (
          !order.stripePaymentIntentId &&
          (!order.stripeIntentStartedAt ||
            Date.now() - order.stripeIntentStartedAt.getTime() >=
              23 * 60 * 60 * 1000)
        ) {
          throw new ConflictException(
            'Intento de pago requiere conciliación manual',
          );
        }
        const amount = new Prisma.Decimal(order.total).mul(100);
        if (
          !amount.isInteger() ||
          !amount.isPositive() ||
          amount.gt(Number.MAX_SAFE_INTEGER)
        )
          throw new BadRequestException('Importe inválido');
        let intent: Stripe.PaymentIntent;
        try {
          intent = order.stripePaymentIntentId
            ? await stripe.paymentIntents.retrieve(order.stripePaymentIntentId)
            : await stripe.paymentIntents.create(
                {
                  amount: amount.toNumber(),
                  currency: 'usd',
                  metadata: { orderId: order.id },
                },
                { idempotencyKey: `minted-order-${order.id}` },
              );
        } catch {
          throw new ServiceUnavailableException(
            'No se pudo contactar a Stripe',
          );
        }
        if (
          intent.amount !== amount.toNumber() ||
          intent.currency !== 'usd' ||
          intent.metadata.orderId !== order.id ||
          !intent.client_secret
        )
          throw new ConflictException('Intento incompatible');
        if (!order.stripePaymentIntentId)
          await tx.order.update({
            where: { id: order.id },
            data: { stripePaymentIntentId: intent.id },
          });
        return { clientSecret: intent.client_secret };
      },
      { timeout: 30000 },
    );
  }

  async webhook(raw: Buffer | undefined, signature: string | undefined) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret)
      throw new ServiceUnavailableException('Webhook no configurado');
    if (!raw || !signature) throw new BadRequestException('Firma inválida');
    let event: Stripe.Event;
    try {
      event = this.stripe().webhooks.constructEvent(raw, signature, secret);
    } catch {
      throw new BadRequestException('Firma inválida');
    }
    if (
      event.type !== 'payment_intent.succeeded' &&
      event.type !== 'payment_intent.payment_failed'
    )
      return { received: true };
    const intent = event.data.object;
    await this.prisma.$transaction(async (tx) => {
      const inserted = await tx.$queryRaw<
        Array<{ id: string }>
      >`INSERT INTO payment_events (id, provider, provider_event_id, event_type, payload, received_at) VALUES (${randomUUID()}::uuid, 'stripe', ${event.id}, ${event.type}, ${JSON.stringify({ intentId: intent.id })}::jsonb, now()) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING id::text AS id`;
      if (!inserted.length) return;
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id::text AS id FROM orders WHERE stripe_payment_intent_id = ${intent.id} FOR UPDATE`;
      if (!locked[0]) throw new ConflictException('Intento desconocido');
      const order = await tx.order.findUniqueOrThrow({
        where: { id: locked[0].id },
      });
      const amount = new Prisma.Decimal(order.total).mul(100);
      if (
        intent.metadata.orderId !== order.id ||
        intent.currency !== 'usd' ||
        !amount.eq(intent.amount) ||
        (event.type === 'payment_intent.succeeded' &&
          intent.amount_received !== intent.amount)
      )
        throw new ConflictException('Importe o intento incompatible');
      if (event.type === 'payment_intent.succeeded') {
        if (
          order.fulfillmentStatus === 'PENDING' &&
          order.paymentStatus === 'PENDING' &&
          order.stockDeductedAt &&
          !order.stockReleasedAt
        ) {
          const changed = await tx.order.updateMany({
            where: {
              id: order.id,
              fulfillmentStatus: 'PENDING',
              paymentStatus: 'PENDING',
              stockReleasedAt: null,
            },
            data: { fulfillmentStatus: 'PROCESSING', paymentStatus: 'PAID' },
          });
          if (changed.count !== 1)
            throw new ConflictException('Estado de orden cambió');
        } else if (
          order.fulfillmentStatus === 'CANCELLED' &&
          (order.paymentStatus === 'PENDING' ||
            order.paymentStatus === 'FAILED')
        ) {
          const changed = await tx.order.updateMany({
            where: {
              id: order.id,
              fulfillmentStatus: 'CANCELLED',
              paymentStatus: order.paymentStatus,
            },
            data: { paymentStatus: 'REFUND_PENDING' },
          });
          if (changed.count !== 1)
            throw new ConflictException('Estado de orden cambió');
        } else if (
          order.paymentStatus !== 'PAID' &&
          order.paymentStatus !== 'REFUND_PENDING'
        )
          throw new ConflictException('Estado de orden incompatible');
      } else if (
        order.fulfillmentStatus === 'PENDING' &&
        order.paymentStatus === 'PENDING'
      ) {
        const changed = await tx.order.updateMany({
          where: {
            id: order.id,
            fulfillmentStatus: 'PENDING',
            paymentStatus: 'PENDING',
            stockDeductedAt: { not: null },
            stockReleasedAt: null,
          },
          data: {
            fulfillmentStatus: 'CANCELLED',
            paymentStatus: 'FAILED',
            stockReleasedAt: new Date(),
          },
        });
        if (changed.count !== 1)
          throw new ConflictException('Estado de orden cambió');
        const items = await tx.orderItem.findMany({
          where: { orderId: order.id },
          orderBy: { productVariantId: 'asc' },
        });
        for (const item of items)
          await tx.productVariant.update({
            where: { id: item.productVariantId },
            data: { stockQuantity: { increment: item.quantity } },
          });
      }
      await tx.paymentEvent.update({
        where: { id: inserted[0]!.id },
        data: { orderId: order.id, processedAt: new Date() },
      });
    });
    return { received: true };
  }
}
