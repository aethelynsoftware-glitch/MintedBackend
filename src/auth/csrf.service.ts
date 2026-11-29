import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateEnvironment } from '../config/env.validation';

interface CsrfPayload {
  nonce: string;
  familyId: string | null;
}

@Injectable()
export class CsrfService {
  private readonly secret = createHmac(
    'sha256',
    validateEnvironment(process.env).JWT_SECRET,
  )
    .update('minted-csrf-v1')
    .digest();

  createToken(familyId: string | null = null): string {
    const payload: CsrfPayload = {
      nonce: randomBytes(32).toString('base64url'),
      familyId,
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
      'base64url',
    );
    return `${encodedPayload}.${this.sign(encodedPayload)}`;
  }

  isValid(
    cookieToken: string | undefined,
    headerToken: string | undefined,
    expectedFamilyId: string | null = null,
  ): boolean {
    if (!cookieToken || !headerToken || !this.equal(cookieToken, headerToken)) {
      return false;
    }

    const [encodedPayload, signature, extra] = cookieToken.split('.');
    if (
      !encodedPayload ||
      !signature ||
      extra ||
      !this.equal(signature, this.sign(encodedPayload))
    ) {
      return false;
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encodedPayload, 'base64url').toString('utf8'),
      ) as Partial<CsrfPayload>;
      return (
        typeof payload.nonce === 'string' &&
        payload.familyId === expectedFamilyId
      );
    } catch {
      return false;
    }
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
