import 'dotenv/config';
import { z } from 'zod';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../generated/prisma/client';
import { UserRole } from '../generated/prisma/enums';
import {
  catalog,
  seedCatalog,
  seedStoreSettings,
} from '../src/store-settings/demo-seed';
import { hashPassword } from '../src/security/password-hasher';
import { validateEnvironment } from '../src/config/env.validation';
import { seedDemoHistory } from './demo-history';

const seedEnvironmentSchema = z.object({
  SEED_ADMIN_EMAIL: z.string().email(),
  SEED_ADMIN_PASSWORD: z.string().min(12),
});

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
      if (process.argv.includes('--demo-history')) {
        await seedDemoHistory(tx);
        await seedCatalog(tx); // Recalculate review caches after inserting demo reviews.
      }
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
