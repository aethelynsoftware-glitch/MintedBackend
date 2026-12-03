import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';
import { PrismaClient } from '../generated/prisma/client';
import { validateEnvironment } from './config/env.validation';
import { CATEGORY_SIZES } from './products/category-sizes';
import { hashPassword } from './security/password-hasher';

const seedSchema = z.object({
  SEED_ADMIN_EMAIL: z.string().trim().toLowerCase().email(),
  SEED_ADMIN_PASSWORD: z.string().min(16).max(128),
});

async function main(): Promise<void> {
  const environment = validateEnvironment(process.env);
  if (environment.NODE_ENV !== 'production')
    throw new Error('This seed requires NODE_ENV=production.');

  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password } =
    seedSchema.parse(process.env);
  const passwordHash = await hashPassword(password);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: environment.DATABASE_URL }),
  });
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('minted-seed-production'))::text`;
      const existing = await tx.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { role: true },
      });
      if (existing && existing.role !== 'ADMIN') {
        throw new Error('The bootstrap email belongs to a customer.');
      }
      if (!existing) {
        await tx.user.create({
          data: {
            email,
            passwordHash,
            firstName: 'MINTED',
            lastName: 'Admin',
            role: 'ADMIN',
          },
        });
      }
      await tx.storeSettings.upsert({
        where: { id: 1 },
        create: { id: 1 },
        update: {},
      });
      await tx.category.createMany({
        data: Object.keys(CATEGORY_SIZES).map((slug) => ({
          slug,
          name: slug.charAt(0).toUpperCase() + slug.slice(1),
        })),
        skipDuplicates: true,
      });
    });
    process.stdout.write('Production seed completed.\n');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Production seed failed.'}\n`,
  );
  process.exitCode = 1;
});
