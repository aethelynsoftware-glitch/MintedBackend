import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { BANCO_ECONOMICO_QR_MOCK } from '../payments/qr-payment.provider';
import { AdminOrdersQueryDto, UpdateOrderStatusDto } from './admin-orders.dto';

@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}
  async list(query: AdminOrdersQueryDto) {
    const search = query.search?.replace(/[\\%_]/g, '\\$&');
    const where: Prisma.OrderWhereInput = {
      ...(query.status ? { fulfillmentStatus: query.status } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
      ...(search
        ? {
            OR: [
              { orderNumber: { contains: search, mode: 'insensitive' } },
              { customerName: { contains: search, mode: 'insensitive' } },
              { customerEmail: { contains: search, mode: 'insensitive' } },
              { qrBankReference: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction(
      [
        this.prisma.order.findMany({
          where,
          select: {
            id: true,
            orderNumber: true,
            customerName: true,
            customerEmail: true,
            customerPhone: true,
            subtotal: true,
            shippingCost: true,
            discountAmount: true,
            total: true,
            paymentStatus: true,
            paymentMethod: true,
            qrBankReference: true,
            fulfillmentStatus: true,
            trackingCode: true,
            shippingAddressSnapshot: true,
            createdAt: true,
            items: {
              select: {
                id: true,
                productVariantId: true,
                productName: true,
                size: true,
                color: true,
                unitPrice: true,
                quantity: true,
                totalPrice: true,
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        this.prisma.order.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      data: data.map(({ qrBankReference, ...order }) => ({
        ...order,
        paymentReference: qrBankReference,
      })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
  async updateStatus(id: string, dto: UpdateOrderStatusDto) {
    if (dto.status === 'CANCELLED') return this.cancelPending(id);
    const trackingCode = dto.trackingCode?.trim();
    if (dto.status === 'SHIPPED' && !trackingCode)
      throw new BadRequestException('Se requiere código de seguimiento');
    if (dto.status === 'DELIVERED' && dto.trackingCode !== undefined)
      throw new BadRequestException('El seguimiento se define al enviar');
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id::text AS id FROM orders WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Orden no encontrada');
      const order = await tx.order.findUniqueOrThrow({ where: { id } });
      const expected = dto.status === 'SHIPPED' ? 'PROCESSING' : 'SHIPPED';
      const updated = await tx.order.updateMany({
        where: {
          id,
          fulfillmentStatus: expected,
          paymentStatus: 'PAID',
          stockReleasedAt: null,
        },
        data: {
          fulfillmentStatus: dto.status,
          ...(dto.status === 'SHIPPED' ? { trackingCode } : {}),
        },
      });
      if (updated.count !== 1)
        throw new ConflictException('Transición de orden no permitida');
      if (dto.status === 'SHIPPED') {
        await tx.mailOutbox.create({
          data: {
            orderId: id,
            template: 'order_shipped',
            payload: {
              orderId: id,
              orderNumber: order.orderNumber,
              customerEmail: order.customerEmail,
              customerName: order.customerName,
              trackingCode: trackingCode!,
            },
          },
        });
      }
      return {
        id,
        fulfillmentStatus: dto.status,
        trackingCode:
          dto.status === 'SHIPPED' ? trackingCode : order.trackingCode,
      };
    });
  }
  private async cancelPending(id: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id::text AS id FROM orders WHERE id = ${id}::uuid FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('Orden no encontrada');
      const order = await tx.order.findUniqueOrThrow({ where: { id } });
      if (
        order.fulfillmentStatus === 'CANCELLED' &&
        order.paymentStatus === 'REFUNDED'
      ) {
        return {
          id,
          fulfillmentStatus: 'CANCELLED',
          paymentStatus: 'REFUNDED',
          refund: false,
        };
      }
      if (order.fulfillmentStatus === 'DELIVERED')
        throw new ConflictException('No se puede cancelar una orden entregada');
      if (
        order.fulfillmentStatus === 'CANCELLED' &&
        order.paymentStatus === 'REFUND_PENDING'
      ) {
        if (!order.stripePaymentIntentId)
          throw new ConflictException(
            'Intento de pago no disponible para conciliación',
          );
        if (!order.stripeRefundStartedAt)
          await tx.order.update({
            where: { id },
            data: { stripeRefundStartedAt: new Date() },
          });
        return {
          id,
          fulfillmentStatus: 'CANCELLED',
          paymentStatus: 'REFUND_PENDING',
          refund: true,
        };
      }
      const paid =
        order.paymentStatus === 'PAID' &&
        (order.fulfillmentStatus === 'PROCESSING' ||
          order.fulfillmentStatus === 'SHIPPED');
      const pending =
        order.paymentStatus === 'PENDING' &&
        order.fulfillmentStatus === 'PENDING';
      if (!paid && !pending)
        throw new ConflictException('Transición de orden no permitida');
      const mockQrRefund = paid && order.qrProvider === BANCO_ECONOMICO_QR_MOCK;
      if (paid && !mockQrRefund && !order.stripePaymentIntentId)
        throw new ConflictException(
          'Intento de pago no disponible para reembolso',
        );
      if (!order.stockDeductedAt || order.stockReleasedAt)
        throw new ConflictException('Reserva de stock no disponible');
      const refund = paid && !mockQrRefund;
      const paymentStatus = refund
        ? 'REFUND_PENDING'
        : mockQrRefund
          ? 'REFUNDED'
          : 'PENDING';
      const changed = await tx.order.updateMany({
        where: {
          id,
          fulfillmentStatus: order.fulfillmentStatus,
          paymentStatus: order.paymentStatus,
          stockDeductedAt: { not: null },
          stockReleasedAt: null,
        },
        data: {
          fulfillmentStatus: 'CANCELLED',
          paymentStatus,
          stockReleasedAt: new Date(),
          ...(refund ? { stripeRefundStartedAt: new Date() } : {}),
        },
      });
      if (changed.count !== 1)
        throw new ConflictException('Transición de orden no permitida');
      const items = await tx.orderItem.findMany({
        where: { orderId: id },
        orderBy: { productVariantId: 'asc' },
      });
      for (const item of items)
        await tx.productVariant.update({
          where: { id: item.productVariantId },
          data: { stockQuantity: { increment: item.quantity } },
        });
      if (mockQrRefund) {
        await tx.paymentEvent.create({
          data: {
            orderId: order.id,
            provider: BANCO_ECONOMICO_QR_MOCK,
            providerEventId: `refunded-${order.qrId}`,
            eventType: 'qr.refunded',
            payload: { qrId: order.qrId, bankReference: order.qrBankReference },
            processedAt: new Date(),
          },
        });
      }
      return {
        id,
        fulfillmentStatus: 'CANCELLED',
        paymentStatus,
        refund,
      };
    });
    if (result.refund) await this.payments.requestRefund(id);
    return {
      id: result.id,
      fulfillmentStatus: result.fulfillmentStatus,
      paymentStatus: result.refund
        ? (
            await this.prisma.order.findUniqueOrThrow({
              where: { id },
              select: { paymentStatus: true },
            })
          ).paymentStatus
        : result.paymentStatus,
    };
  }
}
