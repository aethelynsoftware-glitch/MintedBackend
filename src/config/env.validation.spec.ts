import { validateEnvironment } from './env.validation';

describe('validateEnvironment', () => {
  it('applies the default port to a valid PostgreSQL configuration', () => {
    expect(
      validateEnvironment({
        DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
        JWT_SECRET: 'test-secret-that-is-at-least-thirty-two-characters',
        CORS_ORIGIN: 'http://localhost:5173',
        COOKIE_DOMAIN: '.brand.example',
      }),
    ).toMatchObject({
      DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
      NODE_ENV: 'development',
      PORT: 3000,
      CORS_ORIGIN: 'http://localhost:5173',
      COOKIE_DOMAIN: '.brand.example',
      REFRESH_TOKEN_GRACE_SECONDS: 10,
      ORDER_PAYMENT_TIMEOUT_MINUTES: 30,
      TRUST_PROXY_HOPS: 1,
    });
  });

  it('rejects invalid environment values', () => {
    expect(() =>
      validateEnvironment({
        DATABASE_URL: 'https://example.test/database',
        PORT: '70000',
        JWT_SECRET: 'short',
        CORS_ORIGIN: '*',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('rejects invalid refresh grace and cookie domain values', () => {
    expect(() =>
      validateEnvironment({
        DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
        JWT_SECRET: 'test-secret-that-is-at-least-thirty-two-characters',
        CORS_ORIGIN: 'http://localhost:5173',
        REFRESH_TOKEN_GRACE_SECONDS: '61',
        COOKIE_DOMAIN: 'https://other.example/path',
      }),
    ).toThrow('Invalid environment configuration');
  });

  it('requires TRUST_PROXY_HOPS in production', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
        JWT_SECRET: 'test-secret-that-is-at-least-thirty-two-characters',
        CORS_ORIGIN: 'https://shop.example.com',
      }),
    ).toThrow('TRUST_PROXY_HOPS');
  });
});
