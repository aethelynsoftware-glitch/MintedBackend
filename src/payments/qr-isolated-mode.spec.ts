import { Prisma } from '../../generated/prisma/client';
import { cartCookieOptions } from '../cart/cart-cookie';
import { resetValidatedEnvironmentCacheForTests } from '../config/env.validation';
import { BancoEconomicoQrMockService } from './qr-payment.provider';

describe('isolated QR mode', () => {
  const originalEnvironment = process.env;

  beforeEach(() => {
    process.env = {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture',
      JWT_SECRET: 'isolated-test-fixture-secret-at-least-32-characters',
      CORS_ORIGIN: 'http://127.0.0.1:3000',
      TRUST_PROXY_HOPS: '0',
      QR_MOCK_ENABLED: 'true',
    };
    resetValidatedEnvironmentCacheForTests();
  });

  afterEach(() => {
    process.env = originalEnvironment;
    resetValidatedEnvironmentCacheForTests();
  });

  it('enables the mock in test while preserving secure cart cookies', async () => {
    const provider = new BancoEconomicoQrMockService();
    const charge = await provider.createCharge({
      orderNumber: 'TEST-ORDER',
      totalUsd: new Prisma.Decimal('10'),
    });
    expect(provider.canSimulate(charge.qrProvider)).toBe(true);
    expect(charge.qrCurrency).toBe('BOB');
    expect(cartCookieOptions()).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    });
  });

  it('keeps mock approval disabled in production even when requested', async () => {
    process.env.NODE_ENV = 'production';
    resetValidatedEnvironmentCacheForTests();
    const provider = new BancoEconomicoQrMockService();
    expect(provider.canSimulate('banco_economico_qr_mock')).toBe(false);
    await expect(
      provider.createCharge({
        orderNumber: 'TEST-ORDER',
        totalUsd: new Prisma.Decimal('10'),
      }),
    ).rejects.toThrow('Pago QR no configurado');
  });
});
