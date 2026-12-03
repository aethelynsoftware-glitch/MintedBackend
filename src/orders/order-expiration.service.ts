import { Injectable } from '@nestjs/common';
import { FulfillmentStatus, PaymentStatus } from '../../generated/prisma/enums';
import { validateEnvironment } from '../config/env.validation';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class OrderExpirationService {
  private readonly environment = validateEnvironment(process.env);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Releases an unpaid order exactly once. The conditional UPDATE is the
   * mutex: only the transaction that flips stock_released_at from NULL to a
   * value may restore stock.
   */
  async releaseExpiredOrder(
    orderId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const cutoff = this.cutoff(now);

    return this.prisma.$transaction(async (transaction) => {
      const released = await transaction.$queryRaw<Array<{ id: string }>>`
        UPDATE orders
        SET fulfillment_status = 'CANCELLED'::fulfillment_status,
            payment_status = CASE WHEN qr_expires_at IS NULL
              THEN payment_status ELSE 'FAILED'::payment_status END,
            stock_released_at = now(),
            updated_at = now()
        WHERE id = ${orderId}::uuid
          AND stock_deducted_at IS NOT NULL
          AND stock_released_at IS NULL
          AND fulfillment_status = 'PENDING'::fulfillment_status
          AND payment_status = 'PENDING'::payment_status
          AND (qr_expires_at <= ${now} OR
            (qr_expires_at IS NULL AND created_at <= ${cutoff}))
        RETURNING id::text AS id
      `;

      if (released.length !== 1) {
        return false;
      }

      const items = await transaction.$queryRaw<
        Array<{ variantId: string; quantity: number }>
      >`
        SELECT product_variant_id::text AS "variantId", quantity
        FROM order_items
        WHERE order_id = ${orderId}::uuid
        ORDER BY product_variant_id ASC
      `;

      for (const item of items) {
        await transaction.$executeRaw`
          UPDATE product_variants
          SET stock_quantity = stock_quantity + ${item.quantity}::int,
              updated_at = now()
          WHERE id = ${item.variantId}::uuid
        `;
      }

      return true;
    });
  }

  /**
   * Entry point for the deployment worker. Select a bounded batch of old
   * PENDING/PENDING orders and release each one through the same guarded path.
   * A recommended schedule is every 60 seconds with a limit of 100.
   */
  async expireDueOrders(limit = 100, now: Date = new Date()): Promise<number> {
    const cutoff = this.cutoff(now);
    const dueOrders = await this.prisma.order.findMany({
      where: {
        stockDeductedAt: { not: null },
        stockReleasedAt: null,
        fulfillmentStatus: FulfillmentStatus.PENDING,
        paymentStatus: PaymentStatus.PENDING,
        OR: [
          { qrExpiresAt: { lte: now } },
          { qrExpiresAt: null, createdAt: { lte: cutoff } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      take: Math.min(Math.max(limit, 1), 1_000),
    });

    let released = 0;
    for (const order of dueOrders) {
      if (await this.releaseExpiredOrder(order.id, now)) {
        released += 1;
      }
    }
    return released;
  }

  private cutoff(now: Date): Date {
    return new Date(
      now.getTime() - this.environment.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000,
    );
  }
}
