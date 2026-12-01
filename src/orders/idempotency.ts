import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export interface IdempotencyAddressFingerprint {
  fullName: string;
  email?: string;
  phone?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
}

export interface IdempotencyRequestFingerprintInput {
  scope: string;
  cartId: string;
  customerEmail: string;
  shippingAddress: IdempotencyAddressFingerprint;
  paymentMethod: string;
  notes?: string;
}

export interface IdempotencyCartLine {
  variantId: string;
  quantity: number;
  unitPrice: string;
}

function sha256(canonicalValue: string): string {
  return createHash('sha256').update(canonicalValue).digest('hex');
}

function optional(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Canonical input for a checkout. A different buyer, cart, address, payment
 * method, note or contact email changes the digest. Object keys are written in
 * a fixed order so the hash does not depend on DTO property order.
 */
export function createRequestFingerprint(
  input: IdempotencyRequestFingerprintInput,
): string {
  return sha256(
    JSON.stringify({
      scope: input.scope,
      cartId: input.cartId,
      customerEmail: input.customerEmail.trim().toLowerCase(),
      shippingAddress: {
        fullName: input.shippingAddress.fullName.trim(),
        email: optional(input.shippingAddress.email)?.toLowerCase() ?? null,
        phone: optional(input.shippingAddress.phone),
        addressLine1: input.shippingAddress.addressLine1.trim(),
        addressLine2: optional(input.shippingAddress.addressLine2),
        city: input.shippingAddress.city.trim(),
        state: optional(input.shippingAddress.state),
        postalCode: input.shippingAddress.postalCode.trim(),
        country: input.shippingAddress.country.trim().toUpperCase(),
      },
      paymentMethod: input.paymentMethod,
      notes: optional(input.notes),
    }),
  );
}

/** Cart contents are sorted so line order in the request cannot change the hash. */
export function createCartFingerprint(
  lines: readonly IdempotencyCartLine[],
): string {
  const canonicalLines = lines
    .map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    }))
    .sort((a, b) => a.variantId.localeCompare(b.variantId));

  return sha256(JSON.stringify(canonicalLines));
}

export function assertFingerprintMatches(
  stored: string | null,
  expected: string,
  resource: 'payload' | 'carrito',
): void {
  if (stored !== expected) {
    throw new UnprocessableEntityException(
      `Idempotency-Key ya utilizada con otro ${resource}`,
    );
  }
}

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
