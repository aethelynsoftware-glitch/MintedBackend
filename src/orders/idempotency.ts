import { BadRequestException } from '@nestjs/common';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function normalizeIdempotencyKey(
  header: string | string[] | undefined,
): string | undefined {
  if (header === undefined) {
    return undefined;
  }

  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new BadRequestException(
      'Idempotency-Key debe tener entre 8 y 128 caracteres [A-Za-z0-9._:-]',
    );
  }

  return value;
}

export function userIdempotencyScope(userId: string): string {
  return `user:${userId}`;
}

export function guestIdempotencyScope(sessionHash: string): string {
  return `guest:${sessionHash}`;
}
