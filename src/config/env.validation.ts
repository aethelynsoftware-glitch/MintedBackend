import { z } from 'zod';

const environmentSchema = z
  .object({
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
    GUEST_CART_CREATE_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(10),
    GUEST_CART_CREATE_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3600)
      .default(60),
    ORDER_PAYMENT_TIMEOUT_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_080)
      .default(30),
    QR_MOCK_ENABLED: z.enum(['true', 'false']).optional(),
    QR_MOCK_TTL_MINUTES: z.coerce.number().int().min(15).max(30).default(20),
    QR_MOCK_BOB_PER_USD: z
      .string()
      .regex(/^(?:0\.(?!0+$)\d{1,4}|[1-9]\d{0,3}(?:\.\d{1,4})?)$/)
      .default('7.00'),
    // En producción no hay valor por defecto: detrás de Cloudflare -> Traefik -> API
    // debe ser 2. Un valor incorrecto hace que throttler/login/cart grouping fallen.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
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
  })
  .superRefine((value, ctx) => {
    if (
      value.NODE_ENV === 'production' &&
      value.TRUST_PROXY_HOPS === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TRUST_PROXY_HOPS'],
        message:
          'is required in production; set it to the number of trusted proxies (Cloudflare -> Traefik -> API = 2)',
      });
    }
  });

export interface AppEnvironment extends Omit<
  z.infer<typeof environmentSchema>,
  'TRUST_PROXY_HOPS'
> {
  TRUST_PROXY_HOPS: number;
}

let cachedEnvironment: AppEnvironment | undefined;
let cachedEnvironmentSource: NodeJS.ProcessEnv | undefined;

export function validateEnvironment(
  env: Record<string, string | undefined> = process.env,
): AppEnvironment {
  if (
    env === process.env &&
    cachedEnvironment &&
    cachedEnvironmentSource === env
  ) {
    return cachedEnvironment;
  }

  const result = environmentSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`,
      )
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const environment: AppEnvironment = {
    ...result.data,
    TRUST_PROXY_HOPS:
      result.data.TRUST_PROXY_HOPS ??
      (result.data.NODE_ENV === 'production' ? 0 : 1),
  };

  if (env === process.env) {
    cachedEnvironment = environment;
    cachedEnvironmentSource = env;
  }

  return environment;
}

export function resetValidatedEnvironmentCacheForTests(): void {
  cachedEnvironment = undefined;
  cachedEnvironmentSource = undefined;
}
