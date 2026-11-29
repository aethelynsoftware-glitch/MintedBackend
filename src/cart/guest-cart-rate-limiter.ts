import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import { normalizeAddress, normalizeIpv6Prefix64 } from '../config/client-ip';
import { validateEnvironment } from '../config/env.validation';

/** IPv4 se cuenta por dirección; IPv6 se agrupa por prefijo /64. */
export function guestCartRateLimitKey(ip: string): string {
  const normalized = normalizeAddress(ip);
  return isIP(normalized) === 6
    ? normalizeIpv6Prefix64(normalized)
    : normalized || 'unknown';
}

@Injectable()
export class GuestCartRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly environment = validateEnvironment(process.env);

  consume(ip: string): void {
    const key = guestCartRateLimitKey(ip);
    const now = Date.now();
    const windowMs = this.environment.GUEST_CART_CREATE_WINDOW_SECONDS * 1000;
    const recent = (this.hits.get(key) ?? []).filter(
      (timestamp) => now - timestamp < windowMs,
    );

    if (recent.length >= this.environment.GUEST_CART_CREATE_LIMIT) {
      this.hits.set(key, recent);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Demasiados carritos de invitado creados desde esta IP',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hits.set(key, recent);
    this.prune(now, windowMs);
  }

  private prune(now: number, windowMs: number): void {
    for (const [key, timestamps] of this.hits) {
      const stillRecent = timestamps.filter(
        (timestamp) => now - timestamp < windowMs,
      );
      if (stillRecent.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, stillRecent);
      }
    }
  }
}
