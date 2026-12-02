import {
  demoResetDatabaseAllowed,
  demoResetEnvironmentAllowed,
} from './demo-reset-policy';
describe('demo reset safety', () => {
  const allowed = { NODE_ENV: 'test', DEMO_RESET_ENABLED: 'true' };
  it('requires explicit opt-in, nonproduction and no Stripe credentials', () => {
    expect(demoResetEnvironmentAllowed(allowed)).toBe(true);
    expect(
      demoResetEnvironmentAllowed({ ...allowed, NODE_ENV: 'production' }),
    ).toBe(false);
    expect(
      demoResetEnvironmentAllowed({ ...allowed, DEMO_RESET_ENABLED: 'false' }),
    ).toBe(false);
    expect(
      demoResetEnvironmentAllowed({
        ...allowed,
        STRIPE_SECRET_KEY: 'configured',
      }),
    ).toBe(false);
    expect(
      demoResetEnvironmentAllowed({
        ...allowed,
        STRIPE_WEBHOOK_SECRET: 'configured',
      }),
    ).toBe(false);
  });
  it('denies the real database name and unrelated databases', () => {
    expect(demoResetDatabaseAllowed('minted')).toBe(false);
    expect(demoResetDatabaseAllowed('other')).toBe(false);
    expect(demoResetDatabaseAllowed('minted_test')).toBe(true);
    expect(demoResetDatabaseAllowed('minted_demo')).toBe(true);
  });
});
