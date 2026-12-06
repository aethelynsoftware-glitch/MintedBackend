import { randomBytes } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { createStagingGate, validateStagingSettings } from './staging-gate';

describe('staging ingress gate', () => {
  const secret = randomBytes(32).toString('hex');
  const valid = {
    NODE_ENV: 'test',
    QR_MOCK_ENABLED: 'true',
    STAGING_GATE_SECRET: secret,
  };

  it('rejects unsafe startup settings and weak or missing ingress keys', () => {
    expect(validateStagingSettings(valid) === secret).toBe(true);
    for (const change of [
      { NODE_ENV: 'production' },
      { QR_MOCK_ENABLED: 'false' },
      { DEMO_RESET_ENABLED: 'true' },
      { STRIPE_LEGACY_ENABLED: 'true' },
      { STRIPE_SECRET_KEY: 'fixture' },
      { STRIPE_WEBHOOK_SECRET: 'fixture' },
      { MAIL_TRANSPORT: 'mock' },
      { MAIL_FROM: 'fixture' },
      { SMTP_HOST: 'fixture' },
      { SMTP_PORT: '465' },
      { STAGING_GATE_SECRET: undefined },
      { STAGING_GATE_SECRET: '0'.repeat(64) },
    ]) {
      expect(() => validateStagingSettings({ ...valid, ...change })).toThrow();
    }
  });

  it('guards every route and never reflects supplied keys', async () => {
    const app = express();
    app.use(createStagingGate(secret));
    app.use((_req, res) => res.status(204).end());
    for (const path of ['/health', '/api/v1/payments/qr/mock-webhook']) {
      const missing = await request(app).post(path).expect(404);
      expect(missing.headers['cache-control']).toBe('no-store');
      const invalid = await request(app)
        .post(path)
        .set('X-Minted-Staging-Key', randomBytes(32).toString('hex'))
        .expect(404);
      expect(invalid.text).toBe('');
      await request(app)
        .post(path)
        .set('X-Minted-Staging-Key', secret)
        .expect(204);
    }
  });
});
