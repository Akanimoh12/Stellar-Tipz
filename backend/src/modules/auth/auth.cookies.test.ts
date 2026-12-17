import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { ForbiddenError } from '../../common/errors/AppError.js';
import {
  assertMatchingCsrfToken,
  clearRefreshTokenCookies,
  cookieModeRequested,
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  refreshTokenFromRequest,
  setRefreshTokenCookies,
} from './auth.cookies.js';

function fakeRequest(options: {
  body?: unknown;
  headers?: Record<string, string>;
} = {}): Request {
  const headers = options.headers ?? {};
  return {
    body: options.body,
    headers,
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

function fakeResponse(): Response {
  return {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
  } as unknown as Response;
}

describe('cookie-mode refresh helpers (issue #1890)', () => {
  it('detects cookie mode opt-in from the body or the header', () => {
    expect(cookieModeRequested(fakeRequest({ body: { cookieMode: true } }))).toBe(true);
    expect(cookieModeRequested(fakeRequest({ headers: { 'x-cookie-refresh': '1' } }))).toBe(true);
    expect(cookieModeRequested(fakeRequest({ body: { cookieMode: false } }))).toBe(false);
    expect(cookieModeRequested(fakeRequest())).toBe(false);
  });

  it('sets an httpOnly SameSite=Strict refresh cookie and a readable CSRF cookie', () => {
    const res = fakeResponse();
    setRefreshTokenCookies(res, 'rt-123', 'csrf-456', false);

    expect(res.cookie).toHaveBeenCalledWith(
      REFRESH_COOKIE_NAME,
      'rt-123',
      expect.objectContaining({ httpOnly: true, sameSite: 'strict', secure: false }),
    );
    expect(res.cookie).toHaveBeenCalledWith(
      CSRF_COOKIE_NAME,
      'csrf-456',
      expect.objectContaining({ httpOnly: false, sameSite: 'strict', secure: false }),
    );
  });

  it('clears both cookies on logout', () => {
    const res = fakeResponse();
    clearRefreshTokenCookies(res, false);

    expect(res.clearCookie).toHaveBeenCalledTimes(2);
    expect(res.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, expect.any(Object));
    expect(res.clearCookie).toHaveBeenCalledWith(CSRF_COOKIE_NAME, expect.any(Object));
  });

  it('reads the refresh token from the cookie header', () => {
    const req = fakeRequest({
      headers: { cookie: `other=1; ${REFRESH_COOKIE_NAME}=rt-789; ${CSRF_COOKIE_NAME}=csrf-1` },
    });
    expect(refreshTokenFromRequest(req)).toBe('rt-789');
  });

  it('enforces the double-submit CSRF check', () => {
    const headers = {
      cookie: `${REFRESH_COOKIE_NAME}=rt-1; ${CSRF_COOKIE_NAME}=csrf-abc`,
      'x-csrf-token': 'csrf-abc',
    };
    expect(() => assertMatchingCsrfToken(fakeRequest({ headers }))).not.toThrow();

    expect(() =>
      assertMatchingCsrfToken(
        fakeRequest({ headers: { ...headers, 'x-csrf-token': 'wrong' } }),
      ),
    ).toThrow(ForbiddenError);
    expect(() =>
      assertMatchingCsrfToken(fakeRequest({ headers: { cookie: headers.cookie } })),
    ).toThrow(ForbiddenError);
  });
});
