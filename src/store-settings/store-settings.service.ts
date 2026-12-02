import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type StoreSettings } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { UpdateSettingsDto } from './update-settings.dto';
import { catalog, seedCatalog, seedStoreSettings } from './demo-seed';
import {
  demoResetDatabaseAllowed,
  demoResetEnvironmentAllowed,
} from './demo-reset-policy';

@Injectable()
export class StoreSettingsService {
  constructor(private readonly prisma: PrismaService) {}
  async get() {
    const row = await this.prisma.storeSettings.findUnique({
      where: { id: 1 },
    });
    if (!row)
      throw new ServiceUnavailableException(
        'Configuración de tienda no disponible',
      );
    return this.serialize(row);
  }
  private serialize(row: StoreSettings) {
    return {
      ...row,
      freeShippingThreshold: row.freeShippingThreshold.toFixed(2),
      standardShippingRate: row.standardShippingRate.toFixed(2),
    };
  }
  async update(dto: UpdateSettingsDto) {
    if (Object.values(dto).every((value) => value === undefined))
      throw new BadRequestException('No hay cambios');
    if (
      [
        'storeName',
        'currency',
        'freeShippingThreshold',
        'standardShippingRate',
        'enableDiscounts',
      ].some((key) =>
        Object.entries(dto).some(
          ([name, value]) => name === key && value === null,
        ),
      )
    )
      throw new BadRequestException('Campo no admite null');
    const { freeShippingThreshold, standardShippingRate, ...fields } = dto;
    const row = await this.prisma.storeSettings.update({
      where: { id: 1 },
      data: {
        ...fields,
        ...(freeShippingThreshold !== undefined
          ? { freeShippingThreshold: new Prisma.Decimal(freeShippingThreshold) }
          : {}),
        ...(standardShippingRate !== undefined
          ? { standardShippingRate: new Prisma.Decimal(standardShippingRate) }
          : {}),
      },
    });
    return this.serialize(row);
  }
  async resetDemo() {
    if (!demoResetEnvironmentAllowed(process.env)) {
      throw new ForbiddenException('Reset demo no habilitado');
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const databases = await tx.$queryRaw<
            Array<{ name: string }>
          >`SELECT current_database() AS name`;
          if (!databases[0] || !demoResetDatabaseAllowed(databases[0].name))
            throw new ForbiddenException(
              'Base de datos no habilitada para reset demo',
            );
          // NOWAIT fails closed if another transaction is using any affected table.
          await tx.$executeRaw`LOCK TABLE users, refresh_tokens, addresses, wishlists, reviews, newsletter_subscribers, categories, products, product_images, product_variants, carts, cart_items, orders, order_items, payment_events, mail_outbox, order_counters, store_settings IN ACCESS EXCLUSIVE MODE NOWAIT`;
          await tx.paymentEvent.deleteMany();
          await tx.mailOutbox.deleteMany();
          await tx.order.deleteMany();
          await tx.cart.deleteMany();
          await tx.review.deleteMany();
          await tx.wishlist.deleteMany();
          await tx.newsletterSubscriber.deleteMany();
          await tx.user.deleteMany({ where: { role: 'CUSTOMER' } });
          await tx.product.deleteMany();
          await tx.category.deleteMany();
          await tx.orderCounter.deleteMany();
          await seedCatalog(tx);
          await seedStoreSettings(tx);
          return { reset: true, catalogProducts: catalog.length };
        },
        { timeout: 120000 },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2010'
      ) {
        const adapter: unknown = error.meta?.driverAdapterError;
        if (
          typeof adapter === 'object' &&
          adapter !== null &&
          'cause' in adapter
        ) {
          const cause: unknown = adapter.cause;
          if (
            typeof cause === 'object' &&
            cause !== null &&
            'code' in cause &&
            cause.code === '55P03'
          )
            throw new ConflictException(
              'Reset demo ocupado; inténtalo más tarde',
            );
        }
      }
      throw error;
    }
  }
}
