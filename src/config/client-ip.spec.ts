import type { Request } from 'express';
import { guestCartRateLimitKey } from '../cart/guest-cart-rate-limiter';
import { isInCidrs, resolveClientIp } from './client-ip';
import { validateEnvironment } from './env.validation';

const environment = validateEnvironment({
  DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
  JWT_SECRET: 'test-secret-that-is-at-least-thirty-two-characters',
  CORS_ORIGIN: 'http://localhost:5173',
  TRUST_PROXY_HOPS: '2',
  CLOUDFLARE_PROXY_CIDRS: '203.0.113.0/24,2606:4700::/32',
});

function requestLike(
  headers: Record<string, string>,
  remoteAddress: string,
): Pick<Request, 'header' | 'socket'> {
  return {
    header: (name: string) => headers[name.toLowerCase()],
    socket: { remoteAddress },
  } as unknown as Pick<Request, 'header' | 'socket'>;
}

describe('client IP resolution', () => {
  it('accepts CF-Connecting-IP only from a configured Cloudflare peer', () => {
    const headers = {
      'cf-connecting-ip': '198.51.100.7',
      'x-forwarded-for': '10.0.0.1, 203.0.113.9',
    };
    expect(
      resolveClientIp(requestLike(headers, '203.0.113.9'), environment),
    ).toBe('198.51.100.7');
    expect(
      resolveClientIp(requestLike(headers, '172.18.0.5'), environment),
    ).toBe('10.0.0.1');
  });

  it('falls back to the socket address when trust proxy hops is zero', () => {
    const noProxy = validateEnvironment({
      DATABASE_URL: 'postgresql://minted:secret@localhost:5432/minted',
      JWT_SECRET: 'test-secret-that-is-at-least-thirty-two-characters',
      CORS_ORIGIN: 'http://localhost:5173',
      TRUST_PROXY_HOPS: '0',
    });
    expect(
      resolveClientIp(
        requestLike({ 'x-forwarded-for': '198.51.100.7' }, '10.0.0.4'),
        noProxy,
      ),
    ).toBe('10.0.0.4');
  });

  it('matches IPv4 and IPv6 CIDRs and groups IPv6 by /64', () => {
    expect(isInCidrs('203.0.113.42', ['203.0.113.0/24'])).toBe(true);
    expect(isInCidrs('203.0.114.42', ['203.0.113.0/24'])).toBe(false);
    expect(isInCidrs('2606:4700:abcd::1', ['2606:4700::/32'])).toBe(true);
    expect(isInCidrs('203.0.113.42', ['2606:4700::/32'])).toBe(false);
    expect(isInCidrs('2606:4700:abcd::1', ['203.0.113.0/24'])).toBe(false);
    expect(guestCartRateLimitKey('2001:db8:abcd:12::1')).toBe(
      '2001:db8:abcd:12::/64',
    );
    expect(guestCartRateLimitKey('2001:db8:abcd:99::2')).toBe(
      '2001:db8:abcd:99::/64',
    );
    expect(guestCartRateLimitKey('::ffff:192.0.2.10')).toBe('192.0.2.10');
  });
});
