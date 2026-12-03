import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ALL_CATALOG_SIZES, CATEGORY_SIZES } from '../products/category-sizes';
import {
  AdminListDto,
  CreateProductDto,
  InventoryListDto,
  StockDto,
  SpecificationsDto,
  UpdateProductDto,
  VariantDto,
} from './admin-products.dto';

const productRelations = {
  variants: { orderBy: { id: 'asc' } },
  images: { orderBy: { displayOrder: 'asc' } },
  category: true,
} satisfies Prisma.ProductInclude;

@Injectable()
export class AdminProductsService {
  constructor(private readonly prisma: PrismaService) {}

  private async mapErrors<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('SKU, slug o variante duplicada');
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new NotFoundException('Recurso no encontrado');
      throw error;
    }
  }
  private assertSizes(slug: string, sizes: readonly string[]) {
    const allowed = CATEGORY_SIZES[slug] ?? ALL_CATALOG_SIZES;
    if (sizes.some((size) => !allowed.includes(size)))
      throw new BadRequestException('Talla no permitida para la categoría');
  }
  private assertPrice(price: Prisma.Decimal, compare: Prisma.Decimal | null) {
    if (compare && compare.lt(price))
      throw new BadRequestException(
        'compareAtPrice debe ser mayor o igual al precio',
      );
  }
  private rejectNulls(value: object, allowed: readonly string[] = []) {
    if (
      Object.entries(value).some(
        ([key, val]) => val === null && !allowed.includes(key),
      )
    )
      throw new BadRequestException('Un campo no admite null');
  }
  async list(query: AdminListDto) {
    const search = query.search?.replaceAll('_', '\\_');
    const where: Prisma.ProductWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction(
      [
        this.prisma.product.findMany({
          where,
          include: productRelations,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        this.prisma.product.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  get(id: string) {
    return this.mapErrors(() =>
      this.prisma.product.findUniqueOrThrow({
        where: { id },
        include: productRelations,
      }),
    );
  }

  listCategories() {
    return this.prisma.category.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async lowStock(query: InventoryListDto) {
    const where: Prisma.ProductVariantWhereInput = {
      stockQuantity: { lte: 5 },
    };
    const [data, total] = await this.prisma.$transaction(
      [
        this.prisma.productVariant.findMany({
          where,
          include: { product: { select: { id: true, name: true, sku: true } } },
          orderBy: [{ stockQuantity: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        this.prisma.productVariant.count({ where }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
  private specifications(input: SpecificationsDto): Prisma.InputJsonObject {
    this.rejectNulls(input);
    return {
      ...(input.materials !== undefined ? { materials: input.materials } : {}),
      ...(input.care !== undefined ? { care: input.care } : {}),
      ...(input.shipping !== undefined ? { shipping: input.shipping } : {}),
    };
  }
  async create(dto: CreateProductDto) {
    this.rejectNulls(dto, ['compareAtPrice', 'badge', 'style']);
    for (const v of dto.variants) this.rejectNulls(v);
    for (const image of dto.images ?? []) this.rejectNulls(image, ['altText']);
    const price = new Prisma.Decimal(dto.price);
    const compareAtPrice =
      dto.compareAtPrice == null
        ? null
        : new Prisma.Decimal(dto.compareAtPrice);
    this.assertPrice(price, compareAtPrice);
    return this.mapErrors(() =>
      this.prisma.$transaction(async (tx) => {
        const category = await tx.category.findUnique({
          where: { id: dto.categoryId },
        });
        if (!category) throw new NotFoundException('Categoría no encontrada');
        this.assertSizes(
          category.slug,
          dto.variants.map((v) => v.size),
        );
        return tx.product.create({
          data: {
            categoryId: dto.categoryId,
            sku: dto.sku,
            name: dto.name,
            slug: dto.slug,
            description: dto.description,
            ...(dto.specifications !== undefined
              ? { specifications: this.specifications(dto.specifications) }
              : {}),
            price,
            compareAtPrice,
            badge: dto.badge,
            status: dto.status,
            style: dto.style,
            variants: { create: dto.variants },
            images: { create: dto.images ?? [] },
          },
          include: { variants: true, images: true },
        });
      }),
    );
  }
  async update(id: string, dto: UpdateProductDto) {
    this.rejectNulls(dto, ['compareAtPrice', 'badge', 'style']);
    for (const image of dto.images ?? []) this.rejectNulls(image, ['altText']);
    return this.mapErrors(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id::text AS id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
        if (!locked.length)
          throw new NotFoundException('Producto no encontrado');
        const current = await tx.product.findUniqueOrThrow({
          where: { id },
          include: { variants: true },
        });
        const category = await tx.category.findUnique({
          where: { id: dto.categoryId ?? current.categoryId },
        });
        if (!category) throw new NotFoundException('Categoría no encontrada');
        this.assertSizes(
          category.slug,
          current.variants.map((v) => v.size),
        );
        const price =
          dto.price === undefined
            ? current.price
            : new Prisma.Decimal(dto.price);
        const compareAtPrice =
          dto.compareAtPrice === undefined
            ? current.compareAtPrice
            : dto.compareAtPrice === null
              ? null
              : new Prisma.Decimal(dto.compareAtPrice);
        this.assertPrice(price, compareAtPrice);
        const { images, specifications, ...fields } = dto;
        if (images !== undefined) {
          await tx.productImage.deleteMany({ where: { productId: id } });
          if (images.length)
            await tx.productImage.createMany({
              data: images.map((image) => ({ ...image, productId: id })),
            });
        }
        return tx.product.update({
          where: { id },
          data: {
            ...fields,
            price,
            compareAtPrice,
            ...(specifications !== undefined
              ? { specifications: this.specifications(specifications) }
              : {}),
          },
          include: { variants: true, images: true },
        });
      }),
    );
  }
  async archive(id: string) {
    return this.update(id, { status: 'ARCHIVED' });
  }
  async addVariant(id: string, dto: VariantDto) {
    this.rejectNulls(dto);
    return this.mapErrors(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id::text AS id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
        if (!locked.length)
          throw new NotFoundException('Producto no encontrado');
        const product = await tx.product.findUniqueOrThrow({
          where: { id },
          include: { category: true },
        });
        this.assertSizes(product.category.slug, [dto.size]);
        return tx.productVariant.create({ data: { ...dto, productId: id } });
      }),
    );
  }
  async updateVariant(id: string, variantId: string, dto: VariantDto) {
    this.rejectNulls(dto);
    return this.mapErrors(() =>
      this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id::text AS id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
        if (!locked.length)
          throw new NotFoundException('Producto no encontrado');
        const product = await tx.product.findUniqueOrThrow({
          where: { id },
          include: { category: true },
        });
        this.assertSizes(product.category.slug, [dto.size]);
        const updated = await tx.productVariant.updateMany({
          where: { id: variantId, productId: id },
          data: dto,
        });
        if (updated.count !== 1)
          throw new NotFoundException('Variante no encontrada');
        return tx.productVariant.findUniqueOrThrow({
          where: { id: variantId },
        });
      }),
    );
  }

  async setStock(id: string, variantId: string, dto: StockDto) {
    this.rejectNulls(dto);
    const updated = await this.prisma.productVariant.updateMany({
      where: { id: variantId, productId: id },
      data: { stockQuantity: dto.stockQuantity },
    });
    if (updated.count !== 1)
      throw new NotFoundException('Variante no encontrada');
    return { id: variantId, stockQuantity: dto.stockQuantity };
  }
}
