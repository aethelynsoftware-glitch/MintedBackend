import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, ProductStatus } from '../../generated/prisma/client';
import { PaymentMethod } from '../../generated/prisma/enums';
import { PrismaService } from '../database/prisma.service';
import { MailService } from '../mail/mail.service';
import { QrPaymentProvider } from '../payments/qr-payment.provider';
import type {
  ApiPaymentMethod,
  CreateOrderDto,
  ShippingAddressDto,
} from './dto/create-order.dto';
import {
  createGuestAccessToken,
  guestAccessTokenMatches,
  hashGuestAccessToken,
} from './guest-access';
import {
  assertFingerprintMatches,
  createCartFingerprint,
  createRequestFingerprint,
  guestIdempotencyScope,
  userIdempotencyScope,
} from './idempotency';
import { formatOrderNumber, MAX_ORDER_SEQUENCE } from './order-number';
import type { OrderHistoryQueryDto } from './dto/order-history-query.dto';

export interface OrderRequestContext {
  userId?: string;
  userEmail?: string;
  sessionToken?: string;
}

export interface OrderItemResponse {
  id: string;
  variantId: string;
  productName: string;
  size: string;
  color: string;
  unitPrice: string;
  quantity: number;
  totalPrice: string;
  /** Current catalog image; order-item snapshots do not contain an image. */
  imageUrl: string | null;
}

export interface ShippingAddressSnapshot {
  fullName: string;
  email?: string;
  phone?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
}

export interface OrderResponse {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  subtotal: string;
  shippingCost: string;
  discountAmount: string;
  total: string;
  paymentStatus: string;
  paymentMethod: string | null;
  paymentReference: string | null;
  qrPayment: {
    qrId: string;
    imageDataUrl: string;
    amount: string;
    currency: string;
    reference: string;
    merchant: string;
    expiresAt: string;
    canSimulate: boolean;
    bankReference: string | null;
    paidAt: string | null;
  } | null;
  fulfillmentStatus: string;
  trackingCode: string | null;
  shippingAddress: ShippingAddressSnapshot | { raw: string };
  notes: string | null;
  createdAt: string;
  items: OrderItemResponse[];
  guestAccessToken?: string;
}

export interface CreateOrderResult {
  order: OrderResponse;
  idempotencyReplayed: boolean;
}

type OrderWithItems = Prisma.OrderGetPayload<{ include: { items: true } }>;

interface CartLineRow {
  itemId: string;
  variantId: string;
  productId: string;
  productName: string;
  sku: string;
  size: string;
  color: string;
  unitPrice: string;
  quantity: number;
  productStatus: ProductStatus;
  categoryActive: boolean;
}

type TransactionResult =
  | {
      kind: 'created';
      order: OrderWithItems;
      guestAccessToken?: string;
    }
  | { kind: 'replayed'; order: OrderWithItems };

const PAYMENT_METHOD_MAP: Record<ApiPaymentMethod, PaymentMethod> = {
  credit_card: PaymentMethod.CREDIT_CARD,
  paypal: PaymentMethod.PAYPAL,
  transfer: PaymentMethod.TRANSFER,
  qr_banco_economico: PaymentMethod.QR_BANCO_ECONOMICO,
};

const API_PAYMENT_METHOD_BY_ENUM: Record<PaymentMethod, ApiPaymentMethod> = {
  [PaymentMethod.CREDIT_CARD]: 'credit_card',
  [PaymentMethod.PAYPAL]: 'paypal',
  [PaymentMethod.TRANSFER]: 'transfer',
  [PaymentMethod.QR_BANCO_ECONOMICO]: 'qr_banco_economico',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasPrismaCode(error: unknown, code: string): boolean {
  return (
    isRecord(error) &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

function isCounterRangeError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes('order_counters_value_range_check')
  );
}

function parseShippingAddress(
  snapshot: string,
): ShippingAddressSnapshot | { raw: string } {
  try {
    const parsed: unknown = JSON.parse(snapshot) as unknown;
    if (isRecord(parsed) && typeof parsed.fullName === 'string') {
      return parsed as unknown as ShippingAddressSnapshot;
    }
  } catch {
    // Older rows may contain a plain-text snapshot; expose it verbatim.
  }
  return { raw: snapshot };
}

function buildShippingSnapshot(
  address: ShippingAddressDto,
  customerEmail: string,
): string {
  const snapshot: ShippingAddressSnapshot = {
    fullName: address.fullName,
    email: customerEmail,
    ...(address.phone ? { phone: address.phone } : {}),
    addressLine1: address.addressLine1,
    ...(address.addressLine2 ? { addressLine2: address.addressLine2 } : {}),
    city: address.city,
    ...(address.state ? { state: address.state } : {}),
    postalCode: address.postalCode,
    country: address.country,
  };
  return JSON.stringify(snapshot);
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly qrProvider: QrPaymentProvider,
  ) {}

  async createOrder(
    context: OrderRequestContext,
    dto: CreateOrderDto,
    idempotencyKey: string | undefined,
  ): Promise<CreateOrderResult> {
    const sessionHash = context.sessionToken
      ? this.hashSession(context.sessionToken)
      : undefined;

    if (!context.userId && !sessionHash) {
      throw new BadRequestException('No hay un carrito para procesar');
    }

    const customerEmail =
      context.userEmail ?? dto.shippingAddress.email?.trim().toLowerCase();
    if (!customerEmail) {
      throw new BadRequestException(
        'El email de contacto es obligatorio para invitados',
      );
    }

    const scope = context.userId
      ? userIdempotencyScope(context.userId)
      : guestIdempotencyScope(sessionHash!);

    let result: TransactionResult;
    try {
      result = await this.prisma.$transaction((transaction) =>
        this.createOrderInTransaction(
          transaction,
          context,
          sessionHash,
          scope,
          idempotencyKey,
          dto,
          customerEmail,
        ),
      );
    } catch (error) {
      if (idempotencyKey && hasPrismaCode(error, 'P2002')) {
        // The normal path replays under the cart lock. A unique violation here
        // can only come from a concurrent request using a different cart for
        // the same buyer and key, so it is a request conflict, not a replay.
        throw new UnprocessableEntityException(
          'Idempotency-Key ya utilizada con otro carrito',
        );
      }
      if (isCounterRangeError(error)) {
        throw new ConflictException(
          'Se agotó el rango de números de orden para este año',
        );
      }
      throw error;
    }

    if (result.kind === 'replayed') {
      return {
        order: this.toOrderResponse(result.order),
        idempotencyReplayed: true,
      };
    }

    await this.enqueueConfirmation(result.order);
    return {
      order: this.toOrderResponse(result.order, result.guestAccessToken),
      idempotencyReplayed: false,
    };
  }

  async getOrderHistory(userId: string, query: OrderHistoryQueryDto) {
    const { page, limit } = query;
    const [orders, total] = await this.prisma.$transaction(
      [
        this.prisma.order.findMany({
          where: { userId },
          include: { items: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.order.count({ where: { userId } }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const images = await this.orderImages(orders);
    return {
      data: orders.map((order) =>
        this.toOrderResponse(order, undefined, images, false),
      ),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getOrder(
    context: OrderRequestContext,
    orderNumber: string,
    guestAccessToken: string | undefined,
  ): Promise<OrderResponse> {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException('Orden no encontrada');
    }

    if (context.userId) {
      if (order.userId !== context.userId) {
        throw new NotFoundException('Orden no encontrada');
      }
    } else {
      if (order.userId !== null) {
        throw new NotFoundException('Orden no encontrada');
      }
      if (
        !guestAccessTokenMatches(guestAccessToken, order.guestAccessTokenHash)
      ) {
        throw new NotFoundException('Orden no encontrada');
      }
    }

    return this.toOrderResponse(
      order,
      undefined,
      await this.orderImages([order]),
    );
  }

  private async orderImages(
    orders: OrderWithItems[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        orders.flatMap((order) =>
          order.items.map((item) => item.productVariantId),
        ),
      ),
    ];
    if (!ids.length) return new Map();
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        product: {
          select: {
            images: {
              where: { isHover: false },
              orderBy: { displayOrder: 'asc' },
              take: 1,
              select: { url: true },
            },
          },
        },
      },
    });
    return new Map(
      variants.flatMap((variant) => {
        const image = variant.product.images[0];
        return image ? [[variant.id, image.url] as [string, string]] : [];
      }),
    );
  }

  private async createOrderInTransaction(
    transaction: Prisma.TransactionClient,
    context: OrderRequestContext,
    sessionHash: string | undefined,
    scope: string,
    idempotencyKey: string | undefined,
    dto: CreateOrderDto,
    customerEmail: string,
  ): Promise<TransactionResult> {
    const cartId = await this.lockCart(transaction, context, sessionHash);

    // The cart row lock serializes retries. Once this transaction owns it, the
    // idempotency row (if any) is final, so we can validate that the retry uses
    // the same request and cart before deciding to replay it.
    if (idempotencyKey) {
      const existing = await transaction.order.findFirst({
        where: { idempotencyScope: scope, idempotencyKey },
        include: { items: true },
      });
      if (existing) {
        assertFingerprintMatches(
          existing.idempotencyFingerprint,
          createRequestFingerprint({
            scope,
            cartId,
            customerEmail,
            shippingAddress: dto.shippingAddress,
            paymentMethod: dto.paymentMethod,
            notes: dto.notes,
          }),
          'payload',
        );

        // After a successful checkout the cart is empty. If it has lines again,
        // they must be the original snapshot; otherwise the key was reused for
        // a different cart and must fail instead of replaying a stale order.
        const currentLines = await this.loadCartLines(transaction, cartId);
        if (currentLines.length > 0) {
          assertFingerprintMatches(
            existing.idempotencyCartFingerprint,
            createCartFingerprint(currentLines),
            'carrito',
          );
        }

        return { kind: 'replayed', order: existing };
      }
    }

    let lines = await this.loadCartLines(transaction, cartId);
    // Admin catalog updates acquire the same product locks before changing
    // availability, price, category or variants. Sort to prevent crossed-cart
    // cycles, then reread the cart so checkout uses the committed values.
    const productIds = [...new Set(lines.map((line) => line.productId))].sort();
    for (const productId of productIds) {
      await transaction.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
    }
    if (productIds.length)
      lines = await this.loadCartLines(transaction, cartId);

    if (lines.length === 0) {
      throw new BadRequestException('El carrito está vacío');
    }

    for (const line of lines) {
      if (line.productStatus !== ProductStatus.ACTIVE || !line.categoryActive) {
        throw new BadRequestException(
          `Producto no disponible: ${line.productName} (${line.size}/${line.color})`,
        );
      }
    }

    const orderNumber = await this.allocateOrderNumber(transaction);

    // The cart is already sorted by variant_id; deducting in that order gives
    // every checkout the same lock order and avoids A+B / B+A deadlocks.
    for (const line of lines) {
      const affected = await transaction.$executeRaw`
        UPDATE product_variants
        SET stock_quantity = stock_quantity - ${line.quantity}::int,
            updated_at = now()
        WHERE id = ${line.variantId}::uuid
          AND stock_quantity >= ${line.quantity}::int
      `;
      if (affected !== 1) {
        throw new BadRequestException(
          `Stock insuficiente para ${line.productName} (${line.size}/${line.color})`,
        );
      }
    }

    const settings = await transaction.storeSettings.findUnique({
      where: { id: 1 },
      select: {
        freeShippingThreshold: true,
        standardShippingRate: true,
      },
    });
    if (!settings) {
      throw new Error('store_settings row 1 is missing');
    }

    const subtotal = lines.reduce(
      (sum, line) =>
        sum.plus(new Prisma.Decimal(line.unitPrice).mul(line.quantity)),
      new Prisma.Decimal(0),
    );
    const discountAmount = new Prisma.Decimal(0);
    const shippingCost =
      subtotal.gt(0) && subtotal.lt(settings.freeShippingThreshold)
        ? settings.standardShippingRate
        : new Prisma.Decimal(0);
    const total = subtotal.plus(shippingCost).minus(discountAmount);
    const qrCharge =
      dto.paymentMethod === 'qr_banco_economico'
        ? await this.qrProvider.createCharge({ orderNumber, totalUsd: total })
        : undefined;

    const guestAccessToken = context.userId
      ? undefined
      : createGuestAccessToken();
    const guestAccessTokenHash = guestAccessToken
      ? hashGuestAccessToken(guestAccessToken)
      : null;

    const order = await transaction.order.create({
      data: {
        orderNumber,
        userId: context.userId ?? null,
        customerName: dto.shippingAddress.fullName,
        customerEmail,
        customerPhone: dto.shippingAddress.phone ?? null,
        subtotal,
        shippingCost,
        discountAmount,
        total,
        paymentMethod: PAYMENT_METHOD_MAP[dto.paymentMethod],
        ...qrCharge,
        shippingAddressSnapshot: buildShippingSnapshot(
          dto.shippingAddress,
          customerEmail,
        ),
        notes: dto.notes ? dto.notes : null,
        stockDeductedAt: new Date(),
        guestAccessTokenHash,
        idempotencyScope: idempotencyKey ? scope : null,
        idempotencyKey: idempotencyKey ?? null,
        idempotencyFingerprint: idempotencyKey
          ? createRequestFingerprint({
              scope,
              cartId,
              customerEmail,
              shippingAddress: dto.shippingAddress,
              paymentMethod: dto.paymentMethod,
              notes: dto.notes,
            })
          : null,
        idempotencyCartFingerprint: idempotencyKey
          ? createCartFingerprint(lines)
          : null,
        items: {
          create: lines.map((line) => {
            const unitPrice = new Prisma.Decimal(line.unitPrice);
            return {
              productVariantId: line.variantId,
              productName: line.productName,
              size: line.size,
              color: line.color,
              unitPrice,
              quantity: line.quantity,
              totalPrice: unitPrice.mul(line.quantity),
            };
          }),
        },
      },
      include: { items: true },
    });

    await transaction.cartItem.deleteMany({ where: { cartId } });

    return {
      kind: 'created',
      order,
      ...(guestAccessToken ? { guestAccessToken } : {}),
    };
  }

  private async lockCart(
    transaction: Prisma.TransactionClient,
    context: OrderRequestContext,
    sessionHash: string | undefined,
  ): Promise<string> {
    const rows = context.userId
      ? await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id::text AS id
          FROM carts
          WHERE user_id = ${context.userId}::uuid
          FOR UPDATE
        `
      : await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id::text AS id
          FROM carts
          WHERE session_id = ${sessionHash!}
            AND user_id IS NULL
            AND expires_at > now()
          FOR UPDATE
        `;

    const cartId = rows[0]?.id;
    if (!cartId) {
      throw new BadRequestException('El carrito está vacío');
    }
    return cartId;
  }

  private async loadCartLines(
    transaction: Prisma.TransactionClient,
    cartId: string,
  ): Promise<CartLineRow[]> {
    return transaction.$queryRaw<CartLineRow[]>`
      SELECT
        ci.id::text AS "itemId",
        pv.id::text AS "variantId",
        pv.product_id::text AS "productId",
        p.name AS "productName",
        pv.sku AS "sku",
        pv.size AS "size",
        pv.color_name AS "color",
        p.price::text AS "unitPrice",
        ci.quantity AS "quantity",
        p.status AS "productStatus",
        c.is_active AS "categoryActive"
      FROM cart_items ci
      JOIN product_variants pv ON pv.id = ci.product_variant_id
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE ci.cart_id = ${cartId}::uuid
      ORDER BY pv.id ASC
    `;
  }

  private async allocateOrderNumber(
    transaction: Prisma.TransactionClient,
  ): Promise<string> {
    const year = new Date().getUTCFullYear();
    const rows = await transaction.$queryRaw<Array<{ lastValue: number }>>`
      INSERT INTO order_counters (year, last_value, updated_at)
      VALUES (${year}, 1, now())
      ON CONFLICT (year)
      DO UPDATE SET
        last_value = order_counters.last_value + 1,
        updated_at = now()
      RETURNING last_value AS "lastValue"
    `;

    const lastValue = rows[0]?.lastValue;
    if (typeof lastValue !== 'number') {
      throw new Error('No se pudo asignar el número de orden');
    }
    if (lastValue > MAX_ORDER_SEQUENCE) {
      throw new ConflictException(
        'Se agotó el rango de números de orden para este año',
      );
    }

    return formatOrderNumber(year, lastValue);
  }

  private async enqueueConfirmation(order: OrderWithItems): Promise<void> {
    try {
      await this.mailService.enqueueOrderConfirmation({
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        total: order.total.toFixed(2),
        items: order.items.map((item) => ({
          productName: item.productName,
          size: item.size,
          color: item.color,
          quantity: item.quantity,
          totalPrice: item.totalPrice.toFixed(2),
        })),
      });
    } catch (error) {
      this.logger.warn(
        `Order confirmation could not be queued: ${order.orderNumber} (${error instanceof Error ? error.name : 'unknown'})`,
      );
    }
  }

  private hashSession(sessionToken: string): string {
    return createHash('sha256').update(sessionToken).digest('hex');
  }

  private toOrderResponse(
    order: OrderWithItems,
    guestAccessToken?: string,
    images?: Map<string, string>,
    includeQr = true,
  ): OrderResponse {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      customerEmail: order.customerEmail,
      customerPhone: order.customerPhone,
      subtotal: order.subtotal.toFixed(2),
      shippingCost: order.shippingCost.toFixed(2),
      discountAmount: order.discountAmount.toFixed(2),
      total: order.total.toFixed(2),
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod
        ? API_PAYMENT_METHOD_BY_ENUM[order.paymentMethod]
        : null,
      paymentReference: order.qrBankReference,
      qrPayment:
        includeQr &&
        order.qrId &&
        order.qrImageDataUrl &&
        order.qrAmount &&
        order.qrCurrency &&
        order.qrMerchant &&
        order.qrExpiresAt
          ? {
              qrId: order.qrId,
              imageDataUrl: order.qrImageDataUrl,
              amount: order.qrAmount.toFixed(2),
              currency: order.qrCurrency,
              reference: order.orderNumber,
              merchant: order.qrMerchant,
              expiresAt: order.qrExpiresAt.toISOString(),
              canSimulate: this.qrProvider.canSimulate(order.qrProvider),
              bankReference: order.qrBankReference,
              paidAt: order.qrPaidAt?.toISOString() ?? null,
            }
          : null,
      fulfillmentStatus: order.fulfillmentStatus,
      trackingCode: order.trackingCode,
      shippingAddress: parseShippingAddress(order.shippingAddressSnapshot),
      notes: order.notes,
      createdAt: order.createdAt.toISOString(),
      items: order.items.map((item) => ({
        id: item.id,
        variantId: item.productVariantId,
        productName: item.productName,
        size: item.size,
        color: item.color,
        unitPrice: item.unitPrice.toFixed(2),
        quantity: item.quantity,
        totalPrice: item.totalPrice.toFixed(2),
        imageUrl: images?.get(item.productVariantId) ?? null,
      })),
      ...(guestAccessToken ? { guestAccessToken } : {}),
    };
  }
}
