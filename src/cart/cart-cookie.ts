import type { CookieOptions } from 'express';
import { validateEnvironment } from '../config/env.validation';

export const CART_COOKIE_NAME = 'cart_session_id';
export const CART_COOKIE_PATH = '/api/v1/cart';

function sharedCookieOptions(): CookieOptions {
  const environment = validateEnvironment(process.env);
  return {
    httpOnly: true,
    secure: environment.NODE_ENV !== 'development',
    sameSite: 'lax',
    path: CART_COOKIE_PATH,
    ...(environment.COOKIE_DOMAIN ? { domain: environment.COOKIE_DOMAIN } : {}),
  };
}

export function cartCookieOptions(): CookieOptions {
  const environment = validateEnvironment(process.env);
  return {
    ...sharedCookieOptions(),
    maxAge: environment.CART_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

export function clearCartCookieOptions(): CookieOptions {
  return sharedCookieOptions();
}
