import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const secretPattern = /^[a-f0-9]{64}$/;

/** Staging is a separate entrypoint; never enable it by changing production mode. */
export function validateStagingSettings(
  env: Record<string, string | undefined>,
): string {
  if (
    env.NODE_ENV !== 'test' ||
    env.QR_MOCK_ENABLED !== 'true' ||
    env.DEMO_RESET_ENABLED === 'true' ||
    env.STRIPE_LEGACY_ENABLED === 'true' ||
    env.STRIPE_SECRET_KEY ||
    env.STRIPE_WEBHOOK_SECRET ||
    env.MAIL_TRANSPORT ||
    env.MAIL_FROM ||
    env.SMTP_HOST ||
    env.SMTP_PORT ||
    env.SMTP_USER ||
    env.SMTP_PASSWORD
  ) {
    throw new Error('Staging configuration is not isolated.');
  }
  const secret = env.STAGING_GATE_SECRET;
  if (!secret || !secretPattern.test(secret) || new Set(secret).size < 10) {
    throw new Error('Staging ingress configuration is invalid.');
  }
  return secret;
}

export function createStagingGate(secret: string) {
  if (!secretPattern.test(secret) || new Set(secret).size < 10) {
    throw new Error('Staging ingress configuration is invalid.');
  }
  const expected = Buffer.from(secret, 'ascii');
  return (request: Request, response: Response, next: NextFunction): void => {
    const supplied = request.get('X-Minted-Staging-Key');
    if (
      !supplied ||
      !secretPattern.test(supplied) ||
      !timingSafeEqual(expected, Buffer.from(supplied, 'ascii'))
    ) {
      response.setHeader('Cache-Control', 'no-store');
      response.status(404).end();
      return;
    }
    next();
  };
}
