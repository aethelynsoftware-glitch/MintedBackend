import { Prisma } from '../../generated/prisma/client';
import { ProductBadge, ProductStatus } from '../../generated/prisma/enums';

type DemoProduct = {
  name: string;
  sku: string;
  slug: string;
  price: string;
  category: string;
  stock: number;
  image: string;
  imageHover?: string;
  badge: ProductBadge | null;
  rating: string;
  reviewsCount: number;
  status: ProductStatus;
  description: string;
  sizes: string[];
  colors: { name: string; hex: string }[];
};

export const catalog: DemoProduct[] = [
  {
    name: 'Camiseta Oversized Premium',
    sku: 'MNT-TSH-001',
    slug: 'camiseta-oversized-premium',
    price: '45.00',
    category: 'Camisetas',
    stock: 24,
    image:
      'https://images.unsplash.com/photo-1580682312385-e94d8de1cf3c?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw1fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1687541160824-366bd3581699?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHwyfHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: ProductBadge.NUEVO,
    rating: '4.50',
    reviewsCount: 127,
    status: ProductStatus.ACTIVE,
    description:
      'Camiseta oversized confeccionada en algodón 100% premium peinado. Caída estructurada y suave al tacto.',
    sizes: ['XS', 'S', 'M', 'L', 'XL'],
    colors: [
      { name: 'Blanco', hex: '#FFFFFF' },
      { name: 'Negro', hex: '#000000' },
      { name: 'Menta', hex: '#A8D5BA' },
    ],
  },
  {
    name: 'Hoodie Minimalista',
    sku: 'MNT-HOD-002',
    slug: 'hoodie-minimalista',
    price: '75.00',
    category: 'Hoodies',
    stock: 12,
    image:
      'https://images.unsplash.com/photo-1551232864-3f0890e580d9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw0fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1551488831-00ddcb6c6bd3?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw3fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: ProductBadge.BESTSELLER,
    rating: '5.00',
    reviewsCount: 89,
    status: ProductStatus.ACTIVE,
    description:
      'Sudadera con capucha en felpa francesa de 400 gsm. Corte holgado sin cordones para estética limpia.',
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [
      { name: 'Negro', hex: '#000000' },
      { name: 'Gris', hex: '#808080' },
      { name: 'Beige', hex: '#D4C5B0' },
    ],
  },
  {
    name: 'Pantalón Cargo Urbano',
    sku: 'MNT-PNT-003',
    slug: 'pantalon-cargo-urbano',
    price: '85.00',
    category: 'Pantalones',
    stock: 4,
    image:
      'https://images.unsplash.com/photo-1467043237213-65f2da53396f?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHwzfHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1629299342303-3f3622666c41?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw4fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: ProductBadge.LIMITED,
    rating: '4.00',
    reviewsCount: 42,
    status: ProductStatus.ACTIVE,
    description:
      'Pantalón cargo de sarga técnica de algodón con bolsillos invisibles y cintura elástica ajustable.',
    sizes: ['S', 'M', 'L'],
    colors: [
      { name: 'Negro', hex: '#000000' },
      { name: 'Beige', hex: '#D4C5B0' },
    ],
  },
  {
    name: 'Camisa de Lino Relaxed',
    sku: 'MNT-SHR-005',
    slug: 'camisa-de-lino-relaxed',
    price: '65.00',
    category: 'Camisetas',
    stock: 18,
    image:
      'https://images.unsplash.com/photo-1620812112510-ea35f4cc7875?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHwxMHx8bWluaW1hbCUyMGZhc2hpb24lMjBjbG90aGluZyUyMHByb2R1Y3RzfGVufDF8fHx8MTc3ODI3MjI4OHww&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1666358060796-0dc91d2a1d8c?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw2fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: null,
    rating: '4.20',
    reviewsCount: 31,
    status: ProductStatus.ACTIVE,
    description:
      'Camisa de lino puro 100% transpirable con botones de madera reciclada. Cuello mao contemporáneo.',
    sizes: ['S', 'M', 'L', 'XL'],
    colors: [
      { name: 'Blanco', hex: '#FFFFFF' },
      { name: 'Beige', hex: '#D4C5B0' },
    ],
  },
  {
    name: 'Chaqueta Minimalista Bomber',
    sku: 'MNT-JCK-006',
    slug: 'chaqueta-minimalista-bomber',
    price: '150.00',
    category: 'Chaquetas',
    stock: 2,
    image:
      'https://images.unsplash.com/photo-1551232864-3f0890e580d9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw0fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1551488831-00ddcb6c6bd3?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw3fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: ProductBadge.BESTSELLER,
    rating: '4.90',
    reviewsCount: 64,
    status: ProductStatus.ACTIVE,
    description:
      'Chaqueta ligera cortavientos resistente al agua. Cierre de cremallera metálica YKK oculta.',
    sizes: ['M', 'L', 'XL'],
    colors: [{ name: 'Negro', hex: '#000000' }],
  },
  {
    name: 'Sneakers Urbanos Blancos',
    sku: 'MNT-SNK-004',
    slug: 'sneakers-urbanos-blancos',
    price: '120.00',
    category: 'Accesorios',
    stock: 8,
    image:
      'https://images.unsplash.com/photo-1544441893-675973e31985?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHw5fHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    imageHover:
      'https://images.unsplash.com/photo-1578909541713-3451b5400dbc?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w3Nzg4Nzd8MHwxfHNlYXJjaHwxfHxtaW5pbWFsJTIwZmFzaGlvbiUyMGNsb3RoaW5nJTIwcHJvZHVjdHN8ZW58MXx8fHwxNzc4MjcyMjg4fDA&ixlib=rb-4.1.0&q=80&w=1080',
    badge: ProductBadge.NUEVO,
    rating: '4.80',
    reviewsCount: 76,
    status: ProductStatus.ACTIVE,
    description:
      'Zapatillas de piel lisa con suela de caucho vulcanizado ecológico. Plantilla ortopédica ergonómica.',
    sizes: ['39', '40', '41', '42', '43'],
    colors: [{ name: 'Blanco', hex: '#FFFFFF' }],
  },
];

// Additional demo pieces reuse the existing variant logic and stable identifiers.
const additions: Array<{
  base: number;
  name: string;
  sku: string;
  slug: string;
  price: string;
  description: string;
  image: string;
}> = [
  {
    base: 0,
    name: 'Camiseta Essential',
    sku: 'MNT-TSH-007',
    slug: 'camiseta-essential',
    price: '38.00',
    description: 'Una camiseta de líneas limpias para llevar todos los días.',
    image: 'photo-1521572163474-6864f9cf17ab',
  },
  {
    base: 0,
    name: 'Camiseta Boxy',
    sku: 'MNT-TSH-008',
    slug: 'camiseta-boxy',
    price: '42.00',
    description: 'Silueta amplia y tacto suave para un armario versátil.',
    image: 'photo-1503341504253-dff4815485f1',
  },
  {
    base: 1,
    name: 'Sudadera Essential',
    sku: 'MNT-HOD-009',
    slug: 'sudadera-essential',
    price: '69.00',
    description: 'Una capa cómoda de felpa con acabado minimalista.',
    image: 'photo-1556821840-3a63f95609a7',
  },
  {
    base: 1,
    name: 'Hoodie Studio',
    sku: 'MNT-HOD-010',
    slug: 'hoodie-studio',
    price: '82.00',
    description: 'Capucha envolvente y corte relajado para cada estación.',
    image: 'photo-1578681994506-b8f463449011',
  },
  {
    base: 2,
    name: 'Pantalón Straight',
    sku: 'MNT-PNT-011',
    slug: 'pantalon-straight',
    price: '78.00',
    description: 'Corte recto y construcción práctica para el día a día.',
    image: 'photo-1473966968600-fa801b869a1a',
  },
  {
    base: 2,
    name: 'Pantalón Relaxed',
    sku: 'MNT-PNT-012',
    slug: 'pantalon-relaxed',
    price: '88.00',
    description: 'Una silueta relajada que combina comodidad y estructura.',
    image: 'photo-1624378439575-d8705ad7ae80',
  },
  {
    base: 4,
    name: 'Chaqueta Utility',
    sku: 'MNT-JCK-013',
    slug: 'chaqueta-utility',
    price: '135.00',
    description: 'Una capa funcional de inspiración urbana.',
    image: 'photo-1591047139829-d91aecb6caea',
  },
  {
    base: 5,
    name: 'Sneakers Everyday',
    sku: 'MNT-SNK-014',
    slug: 'sneakers-everyday',
    price: '110.00',
    description: 'Calzado de líneas esenciales para acompañar cada paso.',
    image: 'photo-1549298916-b41d501d3772',
  },
];
for (const item of additions) {
  const base = catalog[item.base];
  if (!base) throw new Error(`Missing base product for ${item.sku}`);
  catalog.push({
    ...base,
    ...item,
    image: `https://images.unsplash.com/${item.image}?auto=format&fit=crop&w=1000&q=80`,
    imageHover: undefined,
    badge: ProductBadge.NUEVO,
    rating: '0',
    reviewsCount: 0,
    stock: 24,
  });
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function variantSku(productSku: string, size: string, color: string): string {
  return `${productSku}-${size}-${slugify(color).toUpperCase()}`;
}

function stockForVariant(
  totalStock: number,
  index: number,
  count: number,
): number {
  const baseStock = Math.floor(totalStock / count);
  const remainder = totalStock % count;
  return baseStock + (index < remainder ? 1 : 0);
}

export async function seedCatalog(tx: Prisma.TransactionClient): Promise<void> {
  const categorySlugs = new Map<string, string>();

  for (const product of catalog) {
    const slug = slugify(product.category);
    categorySlugs.set(product.category, slug);
    await tx.category.upsert({
      where: { slug },
      create: {
        name: product.category,
        slug,
        isActive: true,
      },
      update: {
        name: product.category,
        isActive: true,
      },
    });
  }

  for (const item of catalog) {
    const categorySlug = categorySlugs.get(item.category);
    if (!categorySlug) {
      throw new Error(`Missing category for product ${item.sku}`);
    }

    const category = await tx.category.findUniqueOrThrow({
      where: { slug: categorySlug },
      select: { id: true },
    });

    const product = await tx.product.upsert({
      where: { slug: item.slug },
      create: {
        categoryId: category.id,
        sku: item.sku,
        name: item.name,
        slug: item.slug,
        description: item.description,
        specifications: {
          materials:
            item.category === 'Accesorios'
              ? 'Consulta los materiales de esta pieza con nuestro equipo.'
              : item.category === 'Chaquetas'
                ? 'Tejido exterior resistente con acabado suave.'
                : 'Tejido de algodón de tacto suave.',
          care: 'Lavar a máquina en agua fría. No usar blanqueador. Secar al aire.',
          shipping:
            'Envío gratis en compras superiores a $100. Entrega en 3-5 días hábiles.',
        },
        price: new Prisma.Decimal(item.price),
        badge: item.badge,
        ratingCache: new Prisma.Decimal(0),
        reviewsCountCache: 0,
        status: item.status,
      },
      update: {
        categoryId: category.id,
        sku: item.sku,
        name: item.name,
        description: item.description,
        specifications: {
          materials:
            item.category === 'Accesorios'
              ? 'Consulta los materiales de esta pieza con nuestro equipo.'
              : item.category === 'Chaquetas'
                ? 'Tejido exterior resistente con acabado suave.'
                : 'Tejido de algodón de tacto suave.',
          care: 'Lavar a máquina en agua fría. No usar blanqueador. Secar al aire.',
          shipping:
            'Envío gratis en compras superiores a $100. Entrega en 3-5 días hábiles.',
        },
        price: new Prisma.Decimal(item.price),
        badge: item.badge,
        status: item.status,
      },
      select: { id: true },
    });

    // Keep the public rating cache consistent with real reviews, including on reseed.
    const reviewStats = await tx.review.aggregate({
      where: { productId: product.id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    await tx.product.update({
      where: { id: product.id },
      data: {
        ratingCache: new Prisma.Decimal(reviewStats._avg.rating ?? 0),
        reviewsCountCache: reviewStats._count._all,
      },
    });

    const images = [
      { url: item.image, isHover: false },
      ...(item.imageHover ? [{ url: item.imageHover, isHover: true }] : []),
    ];

    for (const [displayOrder, image] of images.entries()) {
      await tx.productImage.upsert({
        where: {
          productId_displayOrder: {
            productId: product.id,
            displayOrder,
          },
        },
        create: {
          productId: product.id,
          url: image.url,
          altText: item.name,
          displayOrder,
          isHover: image.isHover,
        },
        update: {
          url: image.url,
          altText: item.name,
          isHover: image.isHover,
        },
      });
    }

    const variantCount = item.sizes.length * item.colors.length;
    let variantIndex = 0;
    for (const size of item.sizes) {
      for (const color of item.colors) {
        const sku = variantSku(item.sku, size, color.name);
        const stockQuantity = stockForVariant(
          item.stock,
          variantIndex,
          variantCount,
        );
        variantIndex += 1;

        await tx.productVariant.upsert({
          where: { sku },
          create: {
            productId: product.id,
            sku,
            size,
            colorName: color.name,
            colorHex: color.hex,
            stockQuantity,
          },
          update: {
            productId: product.id,
            size,
            colorName: color.name,
            colorHex: color.hex,
          },
        });
      }
    }
  }
}

export async function seedStoreSettings(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.storeSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      storeName: 'MINTED',
      currency: 'USD',
      freeShippingThreshold: new Prisma.Decimal('100.00'),
      standardShippingRate: new Prisma.Decimal('9.99'),
      supportEmail: 'support@minted.example',
      bannerMessage: 'Envío gratis en pedidos superiores a $100',
      enableDiscounts: true,
    },
    update: {
      storeName: 'MINTED',
      currency: 'USD',
      freeShippingThreshold: new Prisma.Decimal('100.00'),
      standardShippingRate: new Prisma.Decimal('9.99'),
      supportEmail: 'support@minted.example',
      bannerMessage: 'Envío gratis en pedidos superiores a $100',
      enableDiscounts: true,
    },
  });
}
