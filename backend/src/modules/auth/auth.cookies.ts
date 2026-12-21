/**
 * CSRF-safe cookie delivery for refresh tokens (issue #1890).
 *
 * Clients opt in to cookie mode on POST /auth/verify. The refresh token is then
 * delivered only in an httpOnly, SameSite=Strict cookie and a matching,
 * JS-readable double-submit CSRF token is set in a second cookie. Refresh
 * requests must echo the CSRF cookie value in the X-CSRF-Token header.
 *
 * NOTE: SameSite=Strict cookies are only sent on same-site requests. Clients
 * served from a different site must proxy the API through their own origin (or
 * opt out of cookie mode and keep using the JSON token flow).
 */

import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { ForbiddenError } from '../../common/errors/AppError.js';

export const REFRESH_COOKIE_NAME = 'tipz_refresh_token';
export const CSRF_COOKIE_NAME = 'tipz_refresh_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const COOKIE_MODE_HEADER_NAME = 'x-cookie-refresh';

const COOKIE_PATH = '/';

export function cookieModeRequested(req: Request): boolean {
  const bodyFlag = (req.body as { cookieMode?: unknown } | undefined)?.cookieMode;
  if (bodyFlag === true) return true;

  const header = req.get(COOKIE_MODE_HEADER_NAME);
  return header === '1' || header?.toLowerCase() === 'true';
}

export function generateCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

function cookieOptions(httpOnly: boolean, secure: boolean) {
  return {
    httpOnly,
    sameSite: 'strict' as const,
    secure,
    path: COOKIE_PATH,
  };
}

/** Sets the httpOnly refresh cookie and the readable double-submit CSRF cookie. */
export function setRefreshTokenCookies(
  res: Response,
  refreshToken: string,
  csrfToken: string,
  secure = process.env.NODE_ENV === 'production',
): void {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions(true, secure));
  res.cookie(CSRF_COOKIE_NAME, csrfToken, cookieOptions(false, secure));
}

export function clearRefreshTokenCookies(
  res: Response,
  secure = process.env.NODE_ENV === 'production',
): void {
  res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions(true, secure));
  res.clearCookie(CSRF_COOKIE_NAME, cookieOptions(false, secure));
}

/** Minimal cookie header parser — avoids adding a dependency for two cookies. */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

export function refreshTokenFromRequest(req: Request): string | undefined {
  return parseCookieHeader(req.headers.cookie)[REFRESH_COOKIE_NAME];
}

function csrfTokenFromRequest(req: Request): string | undefined {
  return parseCookieHeader(req.headers.cookie)[CSRF_COOKIE_NAME];
}

/** Double-submit check: readable cookie value must equal the request header. */
export function assertMatchingCsrfToken(req: Request): void {
  const cookieToken = csrfTokenFromRequest(req);
  const headerToken = req.get(CSRF_HEADER_NAME);

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    throw new ForbiddenError('CSRF token mismatch');
  }
}
