import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, ProductStatus } from '../../generated/prisma/client';
import { validateEnvironment } from '../config/env.validation';
import { PrismaService } from '../database/prisma.service';
import { GuestCartRateLimiter } from './guest-cart-rate-limiter';
import { AddCartItemDto } from './dto/add-cart-item.dto';

export interface CartRequestContext {
  userId?: string;
  sessionToken?: string;
  ip: string;
}

export type CartStockIssue =
  'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | 'PRODUCT_UNAVAILABLE';

export interface CartLineResponse {
  id: string;
  variantId: string;
  productId: string;
  name: string;
  slug: string;
  sku: string;
  size: string;
  colorName: string;
  colorHex: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  available: boolean;
  stockIssue: CartStockIssue | null;
  maxQuantity: number;
}

export interface CartResponse {
  items: CartLineResponse[];
  itemCount: number;
  subtotal: string;
  discount: string;
  shippingCost: string;
  total: string;
}

export interface CartResult {
  cart: CartResponse;
  sessionToken?: string;
  clearSessionCookie?: boolean;
}

interface CartLineRow {
  id: string;
  variantId: string;
  productId: string;
  name: string;
  slug: string;
  sku: string;
  size: string;
  colorName: string;
  colorHex: string;
  quantity: number;
  stockQuantity: number;
  productStatus: ProductStatus;
  categoryActive: boolean;
  unitPrice: string;
  freeShippingThreshold: string;
  standardShippingRate: string;
}

interface CartLookup {
  cartId?: string;
  sessionToken?: string;
  clearSessionCookie?: boolean;
}

interface WritableCartLookup extends CartLookup {
  cartId: string;
}

@Injectable()
export class CartService {
  private readonly environment = validateEnvironment(process.env);
  private readonly logger = new Logger(CartService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly guestCartRateLimiter: GuestCartRateLimiter,
  ) {}

  async getCart(context: CartRequestContext): Promise<CartResult> {
    const lookup = await this.resolveReadOnlyCart(context);
    if (!lookup.cartId) {
      return {
        cart: this.emptyCart(),
        ...(lookup.clearSessionCookie ? { clearSessionCookie: true } : {}),
      };
    }
    return {
      cart: await this.loadCart(lookup.cartId),
      sessionToken: lookup.sessionToken,
      ...(lookup.clearSessionCookie ? { clearSessionCookie: true } : {}),
    };
  }

  async getItem(
    context: CartRequestContext,
    itemId: string,
  ): Promise<CartLineResponse> {
    const lookup = await this.resolveReadOnlyCart(context);
    if (!lookup.cartId) {
      throw new NotFoundException('Ítem de carrito no encontrado');
    }
    const item = (await this.loadCart(lookup.cartId)).items.find(
      (line) => line.id === itemId,
    );
    if (!item) {
      throw new NotFoundException('Ítem de carrito no encontrado');
    }
    return item;
  }

  async addItem(
    context: CartRequestContext,
    dto: AddCartItemDto,
  ): Promise<CartResult> {
    await this.assertVariantCanBeAdded(dto.variantId, dto.quantity);
    const lookup = await this.resolveWritableCart(context);
    const maxQuantity = this.environment.CART_MAX_LINE_QUANTITY;

    const upserted = await this.prisma.$transaction(async (transaction) => {
      await this.lockCartForMutation(transaction, lookup.cartId);
      return transaction.$queryRaw<Array<{ id: string }>>`
      INSERT INTO cart_items
        (id, cart_id, product_variant_id, quantity, created_at, updated_at)
      SELECT
        gen_random_uuid(),
        ${lookup.cartId}::uuid,
        pv.id,
        ${dto.quantity}::int,
        now(),
        now()
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE pv.id = ${dto.variantId}::uuid
        AND p.status = 'ACTIVE'::product_status
        AND c.is_active = true
        AND pv.stock_quantity >= ${dto.quantity}::int
        AND ${dto.quantity}::int <= ${maxQuantity}::int
      ON CONFLICT (cart_id, product_variant_id)
      DO UPDATE SET
        quantity = cart_items.quantity + EXCLUDED.quantity,
        updated_at = now()
      WHERE cart_items.quantity + EXCLUDED.quantity <= LEAST(
        ${maxQuantity}::int,
        (SELECT stock_quantity FROM product_variants
         WHERE id = EXCLUDED.product_variant_id)
      )
      RETURNING id::text AS id
      `;
    });

    if (upserted.length !== 1) {
      await this.throwAddFailure(
        dto.variantId,
        dto.quantity,
        lookup.cartId,
        maxQuantity,
      );
    }

    return this.cartResult(lookup);
  }

  async updateItemQuantity(
    context: CartRequestContext,
    itemId: string,
    quantity: number,
  ): Promise<CartResult> {
    const lookup = await this.resolveReadOnlyCart(context);
    if (!lookup.cartId) {
      throw new NotFoundException('Ítem de carrito no encontrado');
    }
    const updated = await this.prisma.$transaction(async (transaction) => {
      await this.lockCartForMutation(transaction, lookup.cartId!);
      return transaction.$queryRaw<Array<{ id: string }>>`
      UPDATE cart_items ci
      SET quantity = ${quantity}::int, updated_at = now()
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE ci.id = ${itemId}::uuid
        AND ci.cart_id = ${lookup.cartId}::uuid
        AND pv.id = ci.product_variant_id
        AND pv.stock_quantity >= ${quantity}::int
        AND p.status = 'ACTIVE'::product_status
        AND c.is_active = true
      RETURNING ci.id::text AS id
      `;
    });

    if (updated.length !== 1) {
      const ownItem = await this.prisma.cartItem.findFirst({
        where: { id: itemId, cartId: lookup.cartId },
        select: { id: true },
      });
      if (!ownItem) {
        throw new NotFoundException('Ítem de carrito no encontrado');
      }
      throw new BadRequestException(
        'No se puede actualizar la cantidad: stock insuficiente o producto no disponible',
      );
    }

    return this.cartResult(lookup);
  }

  async removeItem(
    context: CartRequestContext,
    itemId: string,
  ): Promise<CartResult> {
    const lookup = await this.resolveReadOnlyCart(context);
    if (!lookup.cartId) {
      throw new NotFoundException('Ítem de carrito no encontrado');
    }
    const removed = await this.prisma.$transaction(async (transaction) => {
      await this.lockCartForMutation(transaction, lookup.cartId!);
      return transaction.cartItem.deleteMany({
        where: { id: itemId, cartId: lookup.cartId },
      });
    });
    if (removed.count !== 1) {
      throw new NotFoundException('Ítem de carrito no encontrado');
    }
    return this.cartResult(lookup);
  }

  async clearCart(context: CartRequestContext): Promise<CartResult> {
    const lookup = await this.resolveReadOnlyCart(context);
    if (!lookup.cartId) {
      return {
        cart: this.emptyCart(),
        ...(lookup.clearSessionCookie ? { clearSessionCookie: true } : {}),
      };
    }
    await this.prisma.$transaction(async (transaction) => {
      await this.lockCartForMutation(transaction, lookup.cartId!);
      await transaction.cartItem.deleteMany({
        where: { cartId: lookup.cartId },
      });
    });
    return this.cartResult(lookup);
  }

  private async lockCartForMutation(
    transaction: Prisma.TransactionClient,
    cartId: string,
  ): Promise<void> {
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id FROM carts WHERE id = ${cartId}::uuid FOR UPDATE
    `;
    if (rows.length !== 1) {
      throw new NotFoundException('Carrito no encontrado');
    }
  }

  async mergeGuestCartIntoUser(
    userId: string,
    sessionToken: string | undefined,
  ): Promise<boolean> {
    if (!sessionToken) {
      return false;
    }

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const locked = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id::text AS id
          FROM carts
          WHERE session_id = ${this.hashSession(sessionToken)}
            AND user_id IS NULL
            AND expires_at > now()
          FOR UPDATE
        `;
        const guestCartId = locked[0]?.id;
        if (!guestCartId) {
          return false;
        }

        const maxQuantity = this.environment.CART_MAX_LINE_QUANTITY;
        const userCarts = await transaction.$queryRaw<Array<{ id: string }>>`
          INSERT INTO carts (id, user_id, created_at, updated_at)
          VALUES (gen_random_uuid(), ${userId}::uuid, now(), now())
          ON CONFLICT (user_id)
          DO UPDATE SET updated_at = now()
          RETURNING id::text AS id
        `;
        const userCartId = userCarts[0]?.id;
        if (!userCartId) {
          throw new Error('No se pudo resolver el carrito del usuario');
        }

        await transaction.$queryRaw`
          WITH eligible AS (
            SELECT
              ci.product_variant_id AS variant_id,
              LEAST(ci.quantity, ${maxQuantity}::int, pv.stock_quantity) AS quantity
            FROM cart_items ci
            JOIN product_variants pv ON pv.id = ci.product_variant_id
            JOIN products p ON p.id = pv.product_id
            JOIN categories c ON c.id = p.category_id
            WHERE ci.cart_id = ${guestCartId}::uuid
              AND p.status = 'ACTIVE'::product_status
              AND c.is_active = true
              AND pv.stock_quantity > 0
            ORDER BY ci.product_variant_id
          )
          INSERT INTO cart_items
            (id, cart_id, product_variant_id, quantity, created_at, updated_at)
          SELECT gen_random_uuid(), ${userCartId}::uuid, variant_id, quantity, now(), now()
          FROM eligible
          ORDER BY variant_id
          ON CONFLICT (cart_id, product_variant_id)
          DO UPDATE SET
            quantity = LEAST(
              cart_items.quantity + EXCLUDED.quantity,
              ${maxQuantity}::int,
              (SELECT stock_quantity FROM product_variants
               WHERE id = EXCLUDED.product_variant_id)
            ),
            updated_at = now()
        `;

        const deleted = await transaction.cart.deleteMany({
          where: { id: guestCartId, userId: null },
        });
        return deleted.count === 1;
      });
    } catch (error) {
      this.logger.warn(
        `cart merge failed; login continues: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      return false;
    }
  }

  private async cartResult(lookup: CartLookup): Promise<CartResult> {
    if (!lookup.cartId) {
      throw new Error('Cart lookup did not resolve a cart');
    }
    return {
      cart: await this.loadCart(lookup.cartId),
      sessionToken: lookup.sessionToken,
      ...(lookup.clearSessionCookie ? { clearSessionCookie: true } : {}),
    };
  }

  private async resolveReadOnlyCart(
    context: CartRequestContext,
  ): Promise<CartLookup> {
    if (context.userId) {
      const cart = await this.prisma.cart.findUnique({
        where: { userId: context.userId },
        select: { id: true },
      });
      return cart ? { cartId: cart.id } : {};
    }

    if (!context.sessionToken) {
      return {};
    }

    const cart = await this.findGuestCart(context.sessionToken);
    if (!cart) {
      return { clearSessionCookie: true };
    }
    await this.renewGuestCart(cart.id, cart.expiresAt);
    return { cartId: cart.id, sessionToken: context.sessionToken };
  }

  private async resolveWritableCart(
    context: CartRequestContext,
  ): Promise<WritableCartLookup> {
    if (context.userId) {
      const cart = await this.prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO carts (id, user_id, created_at, updated_at)
        VALUES (gen_random_uuid(), ${context.userId}::uuid, now(), now())
        ON CONFLICT (user_id)
        DO UPDATE SET updated_at = now()
        RETURNING id::text AS id
      `;
      const cartId = cart[0]?.id;
      if (!cartId) {
        throw new Error('No se pudo resolver el carrito del usuario');
      }
      return { cartId };
    }

    if (context.sessionToken) {
      const cart = await this.findGuestCart(context.sessionToken);
      if (cart) {
        await this.renewGuestCart(cart.id, cart.expiresAt);
        return { cartId: cart.id, sessionToken: context.sessionToken };
      }
    }

    // Rate limit antes de la limpieza oportunista: no regalamos escritura
    // de purga a IPs ya bloqueadas por creación de carritos.
    this.guestCartRateLimiter.consume(context.ip);
    await this.purgeExpiredGuestCarts();
    const sessionToken = randomBytes(32).toString('base64url');
    const created = await this.prisma.cart.create({
      data: {
        sessionId: this.hashSession(sessionToken),
        expiresAt: this.guestExpiry(),
      },
      select: { id: true },
    });
    return { cartId: created.id, sessionToken };
  }

  private async findGuestCart(sessionToken: string) {
    const sessionId = this.hashSession(sessionToken);
    const cart = await this.prisma.cart.findFirst({
      where: {
        sessionId,
        userId: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, expiresAt: true },
    });
    if (!cart) {
      // El token caducado se elimina en la misma petición que lo detecta.
      await this.prisma.cart.deleteMany({
        where: { sessionId, userId: null, expiresAt: { lte: new Date() } },
      });
      return null;
    }
    return { id: cart.id, expiresAt: cart.expiresAt };
  }

  private async purgeExpiredGuestCarts(): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM carts
      WHERE id IN (
        SELECT id FROM carts
        WHERE user_id IS NULL AND expires_at <= now()
        ORDER BY expires_at ASC
        LIMIT 100
      )
    `;
  }

  private async renewGuestCart(
    cartId: string,
    expiresAt: Date | null,
  ): Promise<void> {
    const ttlMs = this.environment.CART_TTL_DAYS * 24 * 60 * 60 * 1000;
    if (expiresAt && expiresAt.getTime() - Date.now() > ttlMs / 2) {
      return;
    }
    await this.prisma.cart.update({
      where: { id: cartId },
      data: { expiresAt: this.guestExpiry(ttlMs) },
    });
  }

  private guestExpiry(
    ttlMs = this.environment.CART_TTL_DAYS * 24 * 60 * 60 * 1000,
  ): Date {
    return new Date(Date.now() + ttlMs);
  }

  private hashSession(sessionToken: string): string {
    return createHash('sha256').update(sessionToken).digest('hex');
  }

  private async assertVariantCanBeAdded(
    variantId: string,
    quantity: number,
  ): Promise<void> {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      select: {
        stockQuantity: true,
        product: {
          select: {
            status: true,
            category: { select: { isActive: true } },
          },
        },
      },
    });
    if (!variant) {
      throw new NotFoundException('Variante no encontrada');
    }
    if (
      variant.product.status !== ProductStatus.ACTIVE ||
      !variant.product.category.isActive
    ) {
      throw new BadRequestException('El producto no está disponible');
    }
    if (variant.stockQuantity < quantity) {
      throw new BadRequestException('Stock insuficiente');
    }
  }

  private async throwAddFailure(
    variantId: string,
    quantity: number,
    cartId: string,
    maxQuantity: number,
  ): Promise<never> {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      select: {
        stockQuantity: true,
        product: {
          select: {
            status: true,
            category: { select: { isActive: true } },
          },
        },
      },
    });
    if (!variant) {
      throw new NotFoundException('Variante no encontrada');
    }
    if (
      variant.product.status !== ProductStatus.ACTIVE ||
      !variant.product.category.isActive
    ) {
      throw new BadRequestException('El producto no está disponible');
    }
    const currentLine = await this.prisma.cartItem.findUnique({
      where: {
        cartId_productVariantId: { cartId, productVariantId: variantId },
      },
      select: { quantity: true },
    });
    if (variant.stockQuantity < quantity + (currentLine?.quantity ?? 0)) {
      throw new BadRequestException('Stock insuficiente');
    }
    if (quantity + (currentLine?.quantity ?? 0) > maxQuantity) {
      throw new BadRequestException('Cantidad máxima por línea superada');
    }
    throw new BadRequestException('No se pudo añadir la variante al carrito');
  }

  private emptyCart(): CartResponse {
    const zero = new Prisma.Decimal(0).toFixed(2);
    return {
      items: [],
      itemCount: 0,
      subtotal: zero,
      discount: zero,
      shippingCost: zero,
      total: zero,
    };
  }

  private async loadCart(cartId: string): Promise<CartResponse> {
    const rows = await this.prisma.$queryRaw<CartLineRow[]>`
      SELECT
        ci.id::text AS "id",
        ci.product_variant_id::text AS "variantId",
        pv.product_id::text AS "productId",
        p.name AS "name",
        p.slug AS "slug",
        pv.sku AS "sku",
        pv.size AS "size",
        pv.color_name AS "colorName",
        pv.color_hex AS "colorHex",
        ci.quantity AS "quantity",
        pv.stock_quantity AS "stockQuantity",
        p.status AS "productStatus",
        c.is_active AS "categoryActive",
        p.price::text AS "unitPrice",
        ss.free_shipping_threshold::text AS "freeShippingThreshold",
        ss.standard_shipping_rate::text AS "standardShippingRate"
      FROM cart_items ci
      JOIN product_variants pv ON pv.id = ci.product_variant_id
      JOIN products p ON p.id = pv.product_id
      JOIN categories c ON c.id = p.category_id
      CROSS JOIN store_settings ss
      WHERE ci.cart_id = ${cartId}::uuid
      ORDER BY ci.created_at ASC, ci.id ASC
    `;

    let subtotal = new Prisma.Decimal(0);
    let itemCount = 0;
    const items = rows.map((row) => {
      const unitPrice = new Prisma.Decimal(row.unitPrice);
      const lineTotal = unitPrice.mul(row.quantity);
      let stockIssue: CartStockIssue | null = null;

      if (row.productStatus !== ProductStatus.ACTIVE || !row.categoryActive) {
        stockIssue = 'PRODUCT_UNAVAILABLE';
      } else if (row.stockQuantity <= 0) {
        stockIssue = 'OUT_OF_STOCK';
      } else if (row.quantity > row.stockQuantity) {
        stockIssue = 'INSUFFICIENT_STOCK';
      }

      const available = stockIssue === null;
      if (available) {
        subtotal = subtotal.plus(lineTotal);
        itemCount += row.quantity;
      }

      return {
        id: row.id,
        variantId: row.variantId,
        productId: row.productId,
        name: row.name,
        slug: row.slug,
        sku: row.sku,
        size: row.size,
        colorName: row.colorName,
        colorHex: row.colorHex,
        quantity: row.quantity,
        unitPrice: unitPrice.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
        available,
        stockIssue,
        maxQuantity: row.stockQuantity,
      };
    });

    const threshold = rows.length
      ? new Prisma.Decimal(rows[0]!.freeShippingThreshold)
      : new Prisma.Decimal(0);
    const shippingRate = rows.length
      ? new Prisma.Decimal(rows[0]!.standardShippingRate)
      : new Prisma.Decimal(0);
    const discount = new Prisma.Decimal(0);
    const shippingCost =
      subtotal.gt(0) && !subtotal.gte(threshold)
        ? shippingRate
        : new Prisma.Decimal(0);
    const total = subtotal.plus(shippingCost).minus(discount);

    return {
      items,
      itemCount,
      subtotal: subtotal.toFixed(2),
      discount: discount.toFixed(2),
      shippingCost: shippingCost.toFixed(2),
      total: total.toFixed(2),
    };
  }
}
