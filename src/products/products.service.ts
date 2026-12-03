import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ProductBadge, ProductStatus } from '../../generated/prisma/enums';
import { Prisma, type Product } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ALL_CATALOG_SIZES, CATEGORY_SIZES } from './category-sizes';
import { ProductsQueryDto } from './dto/products-query.dto';

const BADGE_LABELS: Record<ProductBadge, string> = {
  [ProductBadge.NUEVO]: 'Nuevo',
  [ProductBadge.BESTSELLER]: 'Bestseller',
  [ProductBadge.LIMITED]: 'Limited',
};

function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

interface ProductCatalogItem {
  name: string;
  slug: string;
  price: string;
  compareAtPrice: string | null;
  badge: string | null;
  stock: number;
  image: string | null;
  imageHover: string | null;
}

export interface ProductCatalogResponse {
  data: ProductCatalogItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ProductDetailResponse {
  id: string;
  name: string;
  slug: string;
  description: string;
  specifications: Prisma.JsonValue;
  price: string;
  compareAtPrice: string | null;
  badge: string | null;
  style: string | null;
  rating: string;
  reviewsCount: number;
  reviews: Array<{
    id: string;
    title: string | null;
    comment: string;
    rating: number;
    isVerifiedPurchase: boolean;
    createdAt: Date;
  }>;
  category: { id: string; name: string; slug: string };
  images: Array<{
    id: string;
    url: string;
    altText: string | null;
    displayOrder: number;
    isHover: boolean;
  }>;
  variants: Array<{
    size: string;
    colorName: string;
    colorHex: string;
    sku: string;
    stockQuantity: number;
  }>;
  related: ProductCatalogItem[];
}

type CatalogProduct = Pick<
  Product,
  'id' | 'name' | 'slug' | 'price' | 'compareAtPrice' | 'badge'
> & {
  images: Array<{ url: string; isHover: boolean }>;
};

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async detail(
    identifier: string,
    isAdmin: boolean,
  ): Promise<ProductDetailResponse> {
    const isUuid =
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
        identifier,
      );
    const product = await this.prisma.product.findFirst({
      where: {
        ...(isUuid ? { id: identifier } : { slug: identifier }),
        ...(!isAdmin
          ? {
              status: ProductStatus.ACTIVE,
              category: { is: { isActive: true } },
            }
          : {}),
      },
      select: {
        id: true,
        categoryId: true,
        name: true,
        slug: true,
        description: true,
        specifications: true,
        price: true,
        compareAtPrice: true,
        badge: true,
        style: true,
        ratingCache: true,
        reviewsCountCache: true,
        reviews: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            title: true,
            comment: true,
            rating: true,
            isVerifiedPurchase: true,
            createdAt: true,
          },
        },
        category: { select: { id: true, name: true, slug: true } },
        images: {
          orderBy: [{ displayOrder: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            url: true,
            altText: true,
            displayOrder: true,
            isHover: true,
          },
        },
        variants: {
          select: {
            id: true,
            size: true,
            colorName: true,
            colorHex: true,
            sku: true,
            stockQuantity: true,
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    const related = await this.prisma.product.findMany({
      where: {
        categoryId: product.categoryId,
        status: ProductStatus.ACTIVE,
        id: { not: product.id },
        category: { is: { isActive: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 4,
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        compareAtPrice: true,
        badge: true,
        images: {
          orderBy: [{ displayOrder: 'asc' }, { id: 'asc' }],
          select: { url: true, isHover: true },
        },
      },
    });
    const relatedStockRows = related.length
      ? await this.prisma.productVariant.groupBy({
          by: ['productId'],
          where: { productId: { in: related.map(({ id }) => id) } },
          _sum: { stockQuantity: true },
        })
      : [];
    const stockByProduct = new Map(
      relatedStockRows.map((row) => [
        row.productId,
        row._sum.stockQuantity ?? 0,
      ]),
    );

    const sizeOrder = new Map(
      (CATEGORY_SIZES[product.category.slug] ?? ALL_CATALOG_SIZES).map(
        (size, index) => [size, index],
      ),
    );
    const variants = product.variants
      .map((variant) => ({ ...variant, size: variant.size.toUpperCase() }))
      .sort((left, right) => {
        const leftIndex = sizeOrder.get(left.size) ?? Number.MAX_SAFE_INTEGER;
        const rightIndex = sizeOrder.get(right.size) ?? Number.MAX_SAFE_INTEGER;
        return (
          leftIndex - rightIndex ||
          compareStrings(left.size, right.size) ||
          compareStrings(left.colorName, right.colorName) ||
          compareStrings(left.sku, right.sku) ||
          compareStrings(left.id, right.id)
        );
      });

    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      description: product.description,
      specifications: product.specifications,
      price: product.price.toFixed(2),
      compareAtPrice: product.compareAtPrice?.toFixed(2) ?? null,
      badge: product.badge ? BADGE_LABELS[product.badge] : null,
      style: product.style,
      rating: product.ratingCache.toFixed(2),
      reviewsCount: product.reviewsCountCache,
      reviews: product.reviews,
      category: product.category,
      images: product.images,
      variants,
      related: related.map((relatedProduct) =>
        this.toCatalogItem(relatedProduct, stockByProduct),
      ),
    };
  }

  async list(query: ProductsQueryDto): Promise<ProductCatalogResponse> {
    const normalizedSizes = query.sizes?.map((size) => size.toUpperCase());
    this.validateSizes(query.category, normalizedSizes);

    const where: Prisma.ProductWhereInput = {
      status: ProductStatus.ACTIVE,
      ...(query.category
        ? {
            category: {
              is: { slug: query.category, isActive: true },
            },
          }
        : {}),
      ...(query.style ? { style: { equals: query.style } } : {}),
      ...(query.minPrice !== undefined || query.maxPrice !== undefined
        ? {
            price: {
              ...(query.minPrice !== undefined
                ? { gte: new Prisma.Decimal(query.minPrice) }
                : {}),
              ...(query.maxPrice !== undefined
                ? { lte: new Prisma.Decimal(query.maxPrice) }
                : {}),
            },
          }
        : {}),
      ...(normalizedSizes?.length || query.colors?.length
        ? {
            variants: {
              some: {
                ...(normalizedSizes?.length
                  ? {
                      size: { in: normalizedSizes },
                      stockQuantity: { gt: 0 },
                    }
                  : {}),
                ...(query.colors?.length
                  ? {
                      colorName: {
                        in: query.colors,
                        mode: 'insensitive',
                      },
                    }
                  : {}),
              },
            },
          }
        : {}),
    };

    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      query.sort === 'price-asc'
        ? [{ price: 'asc' }, { id: 'asc' }]
        : query.sort === 'price-desc'
          ? [{ price: 'desc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }];

    const skip = (query.page - 1) * query.limit;
    const [total, products] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy,
        skip,
        take: query.limit,
        select: {
          id: true,
          name: true,
          slug: true,
          price: true,
          compareAtPrice: true,
          badge: true,
          images: {
            orderBy: { displayOrder: 'asc' },
            select: { url: true, isHover: true },
          },
        },
      }),
    ]);

    const stockRows = products.length
      ? await this.prisma.productVariant.groupBy({
          by: ['productId'],
          where: { productId: { in: products.map(({ id }) => id) } },
          _sum: { stockQuantity: true },
        })
      : [];
    const stockByProduct = new Map(
      stockRows.map((row) => [row.productId, row._sum.stockQuantity ?? 0]),
    );

    return {
      data: products.map((product) =>
        this.toCatalogItem(product, stockByProduct),
      ),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  private validateSizes(
    category: string | undefined,
    sizes: string[] | undefined,
  ): void {
    if (!sizes?.length) {
      return;
    }

    const allowedSizes = category
      ? CATEGORY_SIZES[category]
      : ALL_CATALOG_SIZES;
    if (!allowedSizes) {
      throw new BadRequestException(
        `No hay tallas configuradas para la categoría ${category}`,
      );
    }

    const allowed = new Set(allowedSizes);
    const invalidSize = sizes.find((size) => !allowed.has(size));
    if (invalidSize) {
      throw new BadRequestException(
        `La talla ${invalidSize} no está permitida para la categoría indicada`,
      );
    }
  }

  private toCatalogItem(
    product: CatalogProduct,
    stockByProduct: ReadonlyMap<string, number>,
  ): ProductCatalogItem {
    return {
      name: product.name,
      slug: product.slug,
      price: product.price.toFixed(2),
      compareAtPrice: product.compareAtPrice?.toFixed(2) ?? null,
      badge: product.badge ? BADGE_LABELS[product.badge] : null,
      stock: stockByProduct.get(product.id) ?? 0,
      image: product.images.find((image) => !image.isHover)?.url ?? null,
      imageHover: product.images.find((image) => image.isHover)?.url ?? null,
    };
  }
}
