import { Injectable } from '@nestjs/common';
import { validateEnvironment } from '../config/env.validation';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class OrderExpirationService {
  private readonly environment = validateEnvironment(process.env);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Releases an unpaid order exactly once. The conditional UPDATE is the
   * mutex: only the transaction that flips stock_released_at from NULL to a
   * value may restore stock. Not scheduled yet; a worker must call this with
   * orders older than ORDER_PAYMENT_TIMEOUT_MINUTES.
   */
  async releaseExpiredOrder(
    orderId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const cutoff = new Date(
      now.getTime() - this.environment.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000,
    );

    return this.prisma.$transaction(async (transaction) => {
      const released = await transaction.$queryRaw<Array<{ id: string }>>`
        UPDATE orders
        SET fulfillment_status = 'CANCELLED'::fulfillment_status,
            stock_released_at = now(),
            updated_at = now()
        WHERE id = ${orderId}::uuid
          AND stock_deducted_at IS NOT NULL
          AND stock_released_at IS NULL
          AND fulfillment_status = 'PENDING'::fulfillment_status
          AND payment_status = 'PENDING'::payment_status
          AND created_at <= ${cutoff}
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
}
