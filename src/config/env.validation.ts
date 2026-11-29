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
  REFRESH_TOKEN_GRACE_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60)
    .default(10),
  CART_MAX_LINE_QUANTITY: z.coerce.number().int().min(1).max(100).default(10),
  CART_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  GUEST_CART_CREATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  GUEST_CART_CREATE_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3600)
    .default(60),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  CLOUDFLARE_PROXY_CIDRS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((cidr) => cidr.trim())
        .filter((cidr) => cidr.length > 0),
    )
    .refine(
      (cidrs) =>
        cidrs.every((cidr) => /^[0-9A-Fa-f:.]+(?:\/\d{1,3})?$/.test(cidr)),
      'must be a comma-separated list of IPv4/IPv6 CIDRs',
    ),
  COOKIE_DOMAIN: z
    .string()
    .transform((value) => (value === '' ? undefined : value))
    .optional()
    .refine(
      (value) =>
        value === undefined ||
        /^\.?(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/.test(
          value,
        ),
      'must be a valid cookie domain without scheme or path',
    ),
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
