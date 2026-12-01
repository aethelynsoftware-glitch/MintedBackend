import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit guest secret; stronger than the 128-bit minimum. */
export function createGuestAccessToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashGuestAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function normalizeGuestAccessHeader(
  header: string | string[] | undefined,
): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function guestAccessTokenMatches(
  token: string | undefined,
  storedHash: string | null,
): boolean {
  if (!token || !storedHash) {
    return false;
  }

  const candidate = Buffer.from(hashGuestAccessToken(token), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return (
    candidate.length === expected.length && timingSafeEqual(candidate, expected)
  );
}
