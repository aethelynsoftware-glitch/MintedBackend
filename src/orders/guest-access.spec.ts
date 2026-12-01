import {
  createGuestAccessToken,
  guestAccessTokenMatches,
  hashGuestAccessToken,
} from './guest-access';

describe('guest order access token', () => {
  it('creates 256-bit URL-safe secrets and stores only their hash', () => {
    const token = createGuestAccessToken();
    const hash = hashGuestAccessToken(token);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    expect(guestAccessTokenMatches(token, hash)).toBe(true);
  });

  it('rejects missing or different secrets', () => {
    const token = createGuestAccessToken();
    const hash = hashGuestAccessToken(token);

    expect(guestAccessTokenMatches(undefined, hash)).toBe(false);
    expect(guestAccessTokenMatches('', hash)).toBe(false);
    expect(guestAccessTokenMatches(createGuestAccessToken(), hash)).toBe(false);
    expect(guestAccessTokenMatches(token, null)).toBe(false);
  });
});
