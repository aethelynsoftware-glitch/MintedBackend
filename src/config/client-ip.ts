import { isIP } from 'node:net';
import type { Request } from 'express';
import { validateEnvironment, type AppEnvironment } from './env.validation';

/** Normaliza IPv4-mapeado en IPv6 a su forma IPv4 y elimina el zone id. */
export function normalizeAddress(address: string | undefined): string {
  const raw = (address ?? '').split('%')[0] ?? '';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  if (mapped?.[1]) {
    return mapped[1];
  }
  return raw;
}

function expandIpv6(address: string): string[] {
  const raw = normalizeAddress(address);
  const separator = raw.indexOf('::');
  const left = separator === -1 ? raw : raw.slice(0, separator);
  const right = separator === -1 ? '' : raw.slice(separator + 2);
  const leftGroups = left ? left.split(':') : [];
  const rightGroups = right ? right.split(':') : [];
  const missing = 8 - leftGroups.length - rightGroups.length;
  return [
    ...leftGroups,
    ...Array<string>(Math.max(0, missing)).fill('0'),
    ...rightGroups,
  ].map((group) => group.padStart(4, '0').toLowerCase());
}

/** Devuelve la clave /64 de una IPv6 (p. ej. `2001:db8:1:2::/64`). */
export function normalizeIpv6Prefix64(address: string): string {
  const groups = expandIpv6(address);
  const relevant = groups.slice(0, 4);
  let end = relevant.length;
  while (end > 0 && relevant[end - 1] === '0000') {
    end -= 1;
  }
  return `${relevant
    .slice(0, end)
    .map((group) => group.replace(/^0+(?=[0-9a-f])/, ''))
    .join(':')}::/64`;
}

function addressToBigInt(address: string): bigint | null {
  const normalized = normalizeAddress(address);
  if (isIP(normalized) === 4) {
    return normalized
      .split('.')
      .reduce((value, octet) => (value << 8n) | BigInt(Number(octet)), 0n);
  }
  if (isIP(normalized) === 6) {
    return expandIpv6(normalized).reduce(
      (value, group) => (value << 16n) | BigInt(Number.parseInt(group, 16)),
      0n,
    );
  }
  return null;
}

function cidrRange(
  cidr: string,
): { bits: 32 | 128; value: bigint; mask: bigint } | null {
  const [address, prefixText] = cidr.split('/');
  if (!address || !prefixText) {
    return null;
  }
  const version = isIP(address);
  const bits = version === 4 ? 32 : version === 6 ? 128 : 0;
  if (bits === 0) {
    return null;
  }
  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) {
    return null;
  }
  const value = addressToBigInt(address);
  if (value === null) {
    return null;
  }
  const mask = bits === 32 ? 0xffffffffn : (1n << 128n) - 1n;
  const shifted = mask << BigInt(bits - prefix);
  return {
    bits: bits,
    value: value & (shifted & mask),
    mask: shifted & mask,
  };
}

export function isInCidrs(address: string, cidrs: readonly string[]): boolean {
  const normalized = normalizeAddress(address);
  const version = isIP(normalized);
  const bits = version === 4 ? 32 : version === 6 ? 128 : 0;
  if (bits === 0) {
    return false;
  }
  const candidate = addressToBigInt(normalized);
  if (candidate === null) {
    return false;
  }
  return cidrs.some((cidr) => {
    const range = cidrRange(cidr);
    return (
      range !== null &&
      range.bits === bits &&
      (candidate & range.mask) === range.value
    );
  });
}

/**
 * Las peticiones que llegan de Cloudflare traen `CF-Connecting-IP`, pero ese
 * header solo es autoritativo cuando el par de la conexión está en la lista
 * configurada. En cualquier otro caso se usa la cadena `X-Forwarded-For`
 * recortada por `TRUST_PROXY_HOPS` (Traefik u otros proxies propios).
 */
export function resolveClientIp(
  request: Pick<Request, 'header' | 'socket'>,
  environment: AppEnvironment = validateEnvironment(process.env),
): string {
  const peer = normalizeAddress(request.socket?.remoteAddress);
  const cloudflareIp = normalizeAddress(request.header('cf-connecting-ip'));
  if (
    cloudflareIp &&
    isIP(cloudflareIp) > 0 &&
    isInCidrs(peer, environment.CLOUDFLARE_PROXY_CIDRS)
  ) {
    return cloudflareIp;
  }

  if (environment.TRUST_PROXY_HOPS > 0) {
    const forwarded = request.header('x-forwarded-for');
    if (forwarded) {
      const chain = forwarded
        .split(',')
        .map((value) => normalizeAddress(value.trim()))
        .filter((value) => value.length > 0);
      const candidate = chain[chain.length - environment.TRUST_PROXY_HOPS];
      if (candidate && isIP(candidate) > 0) {
        return candidate;
      }
    }
  }

  return peer || 'unknown';
}
