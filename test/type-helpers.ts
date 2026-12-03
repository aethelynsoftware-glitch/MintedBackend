/** Fail clearly when an expected fixture or response field is missing. */
export function requireValue<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) {
    throw new Error('Expected test fixture or response field to exist');
  }
  return value;
}

export function responseCookies(headers: Record<string, unknown>): string[] {
  const cookies = headers['set-cookie'];
  if (
    !Array.isArray(cookies) ||
    !cookies.every((item) => typeof item === 'string')
  ) {
    throw new Error('Expected Set-Cookie response headers');
  }
  return cookies;
}
