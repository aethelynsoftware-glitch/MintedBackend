export function demoResetEnvironmentAllowed(
  env: Record<string, string | undefined>,
): boolean {
  return (
    ['development', 'test'].includes(env.NODE_ENV ?? '') &&
    env.DEMO_RESET_ENABLED === 'true' &&
    !env.STRIPE_SECRET_KEY &&
    !env.STRIPE_WEBHOOK_SECRET
  );
}
export function demoResetDatabaseAllowed(name: string): boolean {
  return name === 'minted_demo' || name === 'minted_test';
}
