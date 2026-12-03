import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { analyticsPeriod } from './analytics-period';
import { AnalyticsQueryDto } from './analytics-query.dto';

type SummaryRow = {
  totalOrders: bigint;
  salesOrders: bigint;
  activeCustomers: bigint;
  grossRevenue: Prisma.Decimal;
  netRevenue: Prisma.Decimal;
};
type StateRow = { status: string; count: bigint };
type SeriesRow = {
  bucket: string;
  grossRevenue: Prisma.Decimal;
  netRevenue: Prisma.Decimal;
};
function safeCount(value: bigint): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error('Count out of range');
  return n;
}
@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}
  async dashboard(query: AnalyticsQueryDto) {
    const { start, end } = analyticsPeriod(query);
    const bucket = query.group;
    const step = bucket === 'week' ? '1 week' : '1 day';
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<SummaryRow[]>`
        SELECT count(*) AS "totalOrders",
          count(*) FILTER (WHERE payment_status IN ('PAID','REFUND_PENDING')) AS "salesOrders",
          count(DISTINCT user_id) AS "activeCustomers",
          COALESCE(sum(subtotal + shipping_cost) FILTER (WHERE payment_status IN ('PAID','REFUND_PENDING','REFUNDED')),0)::numeric AS "grossRevenue",
          COALESCE(sum(total) FILTER (WHERE payment_status IN ('PAID','REFUND_PENDING')),0)::numeric AS "netRevenue"
        FROM orders WHERE created_at >= ${start} AND created_at < ${end}
      `;
        const states = await tx.$queryRaw<StateRow[]>`
        SELECT fulfillment_status::text AS status, count(*) AS count FROM orders
        WHERE created_at >= ${start} AND created_at < ${end} GROUP BY fulfillment_status
      `;
        const series = await tx.$queryRaw<SeriesRow[]>`
        WITH periods AS (
          SELECT generate_series(date_trunc(${bucket}, ${start}::timestamptz AT TIME ZONE 'UTC'),
            date_trunc(${bucket}, (${end}::timestamptz - interval '1 microsecond') AT TIME ZONE 'UTC'), ${step}::interval) AS bucket
        ), amounts AS (
          SELECT date_trunc(${bucket}, created_at AT TIME ZONE 'UTC') AS bucket,
            COALESCE(sum(subtotal + shipping_cost) FILTER (WHERE payment_status IN ('PAID','REFUND_PENDING','REFUNDED')),0)::numeric AS gross,
            COALESCE(sum(total) FILTER (WHERE payment_status IN ('PAID','REFUND_PENDING')),0)::numeric AS net
          FROM orders WHERE created_at >= ${start} AND created_at < ${end} GROUP BY 1
        )
        SELECT to_char(periods.bucket,'YYYY-MM-DD') AS bucket,
          COALESCE(amounts.gross,0)::numeric AS "grossRevenue", COALESCE(amounts.net,0)::numeric AS "netRevenue"
        FROM periods LEFT JOIN amounts USING (bucket) ORDER BY periods.bucket
      `;
        const topProducts = await tx.$queryRaw<
          Array<{ name: string; units: bigint }>
        >`
          SELECT oi.product_name AS name, sum(oi.quantity)::bigint AS units
          FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.created_at >= ${start} AND o.created_at < ${end}
            AND o.payment_status IN ('PAID', 'REFUND_PENDING')
          GROUP BY oi.product_name ORDER BY units DESC, name ASC LIMIT 5
        `;
        const newCustomers = await tx.user.count({
          where: { role: 'CUSTOMER', createdAt: { gte: start, lt: end } },
        });
        const lowStockVariants = await tx.productVariant.count({
          where: { stockQuantity: { lte: 5 } },
        });
        const recent = await tx.order.findMany({
          where: { createdAt: { gte: start, lt: end } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 5,
          select: {
            id: true,
            orderNumber: true,
            customerName: true,
            total: true,
            paymentStatus: true,
            fulfillmentStatus: true,
            createdAt: true,
          },
        });
        const summary = rows[0];
        if (!summary) throw new Error('Missing analytics summary');
        const salesOrders = safeCount(summary.salesOrders);
        const net = new Prisma.Decimal(summary.netRevenue);
        const orderStatuses: Record<string, number> = {
          PENDING: 0,
          PROCESSING: 0,
          SHIPPED: 0,
          DELIVERED: 0,
          CANCELLED: 0,
        };
        for (const state of states)
          orderStatuses[state.status] = safeCount(state.count);
        return {
          period: {
            from: start.toISOString().slice(0, 10),
            to: new Date(end.getTime() - 86400000).toISOString().slice(0, 10),
            timezone: 'UTC',
            group: bucket,
          },
          metrics: {
            totalOrders: safeCount(summary.totalOrders),
            salesOrders,
            grossRevenue: new Prisma.Decimal(summary.grossRevenue).toFixed(2),
            netRevenue: net.toFixed(2),
            averageOrderValue: salesOrders
              ? net
                  .div(salesOrders)
                  .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
                  .toFixed(2)
              : '0.00',
            newCustomers,
            activeCustomers: safeCount(summary.activeCustomers),
            lowStockVariants,
          },
          orderStatuses,
          topProducts: topProducts.map((row) => ({
            name: row.name,
            units: safeCount(row.units),
          })),
          revenueSeries: series.map((row) => ({
            date: row.bucket,
            grossRevenue: new Prisma.Decimal(row.grossRevenue).toFixed(2),
            netRevenue: new Prisma.Decimal(row.netRevenue).toFixed(2),
          })),
          recentOrders: recent.map((order) => ({
            ...order,
            total: order.total.toFixed(2),
            createdAt: order.createdAt.toISOString(),
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
