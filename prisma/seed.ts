import 'dotenv/config';
import { z } from 'zod';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../generated/prisma/client';
import {
  ProductBadge,
  ProductStatus,
  UserRole,
} from '../generated/prisma/enums';
import { hashPassword } from '../src/security/password-hasher';
import { validateEnvironment } from '../src/config/env.validation';

const seedEnvironmentSchema = z.object({
  SEED_ADMIN_EMAIL: z.string().email(),
  SEED_ADMIN_PASSWORD: z.string().min(12),
});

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

const catalog: DemoProduct[] = [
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

async function seedCatalog(tx: Prisma.TransactionClient): Promise<void> {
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
        price: new Prisma.Decimal(item.price),
        badge: item.badge,
        ratingCache: new Prisma.Decimal(item.rating),
        reviewsCountCache: item.reviewsCount,
        status: item.status,
      },
      update: {
        categoryId: category.id,
        sku: item.sku,
        name: item.name,
        description: item.description,
        price: new Prisma.Decimal(item.price),
        badge: item.badge,
        ratingCache: new Prisma.Decimal(item.rating),
        reviewsCountCache: item.reviewsCount,
        status: item.status,
      },
      select: { id: true },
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

async function seedStoreSettings(tx: Prisma.TransactionClient): Promise<void> {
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

async function seedAdmin(
  tx: Prisma.TransactionClient,
  email: string,
  passwordHash: string,
): Promise<void> {
  const existingAdmin = await tx.user.findFirst({
    where: { email },
    select: { id: true },
  });

  const data = {
    email,
    passwordHash,
    firstName: 'MINTED',
    lastName: 'Admin',
    role: UserRole.ADMIN,
  };

  if (existingAdmin) {
    await tx.user.update({
      where: { id: existingAdmin.id },
      data,
    });
  } else {
    await tx.user.create({ data });
  }
}

async function main(): Promise<void> {
  const allowProduction = process.argv.includes('--allow-production');
  if (process.env.NODE_ENV === 'production' && !allowProduction) {
    throw new Error(
      'Refusing to seed production. Pass --allow-production to proceed explicitly.',
    );
  }

  const environment = validateEnvironment(process.env);
  const seedEnvironment = seedEnvironmentSchema.parse(process.env);
  const email = seedEnvironment.SEED_ADMIN_EMAIL.trim().toLowerCase();
  const passwordHash = await hashPassword(seedEnvironment.SEED_ADMIN_PASSWORD);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: environment.DATABASE_URL }),
  });

  try {
    await prisma.$transaction(async (tx) => {
      await seedCatalog(tx);
      await seedStoreSettings(tx);
      await seedAdmin(tx, email, passwordHash);
    });
    console.log(
      `Seed completed: ${catalog.length} catalog products, one admin, and store settings.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
