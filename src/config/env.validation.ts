import { z } from 'zod';

const environmentSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .url()
    .refine(
      (value) =>
        value.startsWith('postgresql://') || value.startsWith('postgres://'),
      'must be a PostgreSQL connection URL',
    ),
  JWT_SECRET: z.string().min(32),
  CORS_ORIGIN: z
    .string()
    .url()
    .refine(
      (value) => value !== '*',
      'must be an explicit origin, not a wildcard',
    )
    .refine((value) => {
      if (!URL.canParse(value)) {
        return false;
      }
      const origin = new URL(value);
      return origin.origin === value && origin.pathname === '/';
    }, 'must be an origin without a path, query, or fragment'),
});

export type AppEnvironment = z.infer<typeof environmentSchema>;

export function validateEnvironment(
  env: Record<string, string | undefined>,
): AppEnvironment {
  const result = environmentSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`,
      )
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}
