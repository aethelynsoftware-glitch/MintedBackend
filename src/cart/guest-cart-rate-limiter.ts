import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { validateEnvironment } from '../config/env.validation';

@Injectable()
export class GuestCartRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly environment = validateEnvironment(process.env);

  consume(ip: string): void {
    const now = Date.now();
    const windowMs = this.environment.GUEST_CART_CREATE_WINDOW_SECONDS * 1000;
    const recent = (this.hits.get(ip) ?? []).filter(
      (timestamp) => now - timestamp < windowMs,
    );

    if (recent.length >= this.environment.GUEST_CART_CREATE_LIMIT) {
      this.hits.set(ip, recent);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Demasiados carritos de invitado creados desde esta IP',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hits.set(ip, recent);
    this.prune(now, windowMs);
  }

  private prune(now: number, windowMs: number): void {
    for (const [ip, timestamps] of this.hits) {
      const stillRecent = timestamps.filter(
        (timestamp) => now - timestamp < windowMs,
      );
      if (stillRecent.length === 0) {
        this.hits.delete(ip);
      } else {
        this.hits.set(ip, stillRecent);
      }
    }
  }
}
