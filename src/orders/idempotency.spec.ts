import { BadRequestException } from '@nestjs/common';
import {
  guestIdempotencyScope,
  normalizeIdempotencyKey,
  userIdempotencyScope,
} from './idempotency';

describe('idempotency keys', () => {
  it('accepts the documented key alphabet and length', () => {
    expect(normalizeIdempotencyKey('checkout-12345678')).toBe(
      'checkout-12345678',
    );
    expect(normalizeIdempotencyKey(['retry:abc_123'])).toBe('retry:abc_123');
    expect(normalizeIdempotencyKey(undefined)).toBeUndefined();
  });

  it('rejects short, long or unsafe keys', () => {
    expect(() => normalizeIdempotencyKey('short')).toThrow(BadRequestException);
    expect(() => normalizeIdempotencyKey('a'.repeat(129))).toThrow(
      BadRequestException,
    );
    expect(() => normalizeIdempotencyKey('with spaces 123')).toThrow(
      BadRequestException,
    );
  });

  it('scopes the same client key per buyer', () => {
    expect(userIdempotencyScope('user-1')).not.toBe(
      userIdempotencyScope('user-2'),
    );
    expect(guestIdempotencyScope('hash-a')).not.toBe(
      guestIdempotencyScope('hash-b'),
    );
  });
});
