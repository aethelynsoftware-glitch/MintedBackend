import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateEnvironment } from '../config/env.validation';

@Injectable()
export class CsrfService {
  private readonly secret = createHmac(
    'sha256',
    validateEnvironment(process.env).JWT_SECRET,
  )
    .update('minted-csrf-v1')
    .digest();

  createToken(): string {
    const nonce = randomBytes(32).toString('base64url');
    const signature = this.sign(nonce);
    return `${nonce}.${signature}`;
  }

  isValid(
    cookieToken: string | undefined,
    headerToken: string | undefined,
  ): boolean {
    if (!cookieToken || !headerToken || !this.equal(cookieToken, headerToken)) {
      return false;
    }

    const [nonce, signature, extra] = cookieToken.split('.');
    return Boolean(
      nonce && signature && !extra && this.equal(signature, this.sign(nonce)),
    );
  }

  private sign(nonce: string): string {
    return createHmac('sha256', this.secret).update(nonce).digest('base64url');
  }

  private equal(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return (
      leftBuffer.length === rightBuffer.length &&
      timingSafeEqual(leftBuffer, rightBuffer)
    );
  }
}
