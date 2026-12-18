import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/auth/auth.service.js', () => ({
  createChallenge: vi.fn(),
  verifyChallenge: vi.fn(),
  refreshToken: vi.fn(),
  revokeRefreshToken: vi.fn(),
  listSessions: vi.fn(),
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
  getSessionMetadata: vi.fn(() => ({ device: 'test', ipAddress: 'unknown' })),
  verifyAccessToken: vi.fn(),
}));

vi.mock('../src/db/prisma.js', () => ({
  prisma: { user: { findUnique: vi.fn() } },
}));

vi.mock('../src/db/redis.js', () => ({
  redis: {
    zcount: vi.fn(async () => 0),
    zadd: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
  },
}));

import { createApp } from '../src/app.js';
import {
  refreshToken as refreshTokens,
  verifyChallenge,
} from '../src/modules/auth/auth.service.js';
import { REFRESH_COOKIE_NAME, CSRF_COOKIE_NAME } from '../src/modules/auth/auth.cookies.js';

const app = createApp();

const verifyBody = {
  stellarAddress: 'GABCD...TEST',
  signature: 'sig',
  challenge: 'challenge',
};

describe('cookie-mode refresh flow (issue #1890)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyChallenge).mockResolvedValue({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
    });
    vi.mocked(refreshTokens).mockResolvedValue({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
    });
  });

  it('delivers the refresh token in an httpOnly SameSite=Strict cookie when opted in', async () => {
    const res = await request(app)
      .post('/api/v1/auth/verify')
      .send({ ...verifyBody, cookieMode: true });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBe('access-1');
    expect(res.body.csrfToken).toBeTypeOf('string');
    expect(res.body).not.toHaveProperty('refreshToken');

    const cookies: string[] = res.headers['set-cookie'] ?? [];
    const refreshCookie = cookies.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
    const csrfCookie = cookies.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`));
    expect(refreshCookie).toMatch(/HttpOnly/i);
    expect(refreshCookie).toMatch(/SameSite=Strict/i);
    expect(csrfCookie).not.toMatch(/HttpOnly/i);
  });

  it('refreshes with the cookie plus a matching double-submit CSRF header', async () => {
    const verify = await request(app)
      .post('/api/v1/auth/verify')
      .send({ ...verifyBody, cookieMode: true });

    const cookies: string[] = verify.headers['set-cookie'] ?? [];
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies.map((c) => c.split(';')[0]).join('; '))
      .set('X-CSRF-Token', verify.body.csrfToken)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBe('access-2');
    expect(res.body).not.toHaveProperty('refreshToken');
    expect(refreshTokens).toHaveBeenCalledWith('refresh-1', expect.any(Object));
  });

  it('rejects a cookie-mode refresh without a matching CSRF header', async () => {
    const verify = await request(app)
      .post('/api/v1/auth/verify')
      .send({ ...verifyBody, cookieMode: true });

    const cookies: string[] = verify.headers['set-cookie'] ?? [];
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies.map((c) => c.split(';')[0]).join('; '))
      .set('X-CSRF-Token', 'wrong-token')
      .send({});

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(refreshTokens).not.toHaveBeenCalled();
  });

  it('keeps the JSON token flow unchanged when cookie mode is not requested', async () => {
    const res = await request(app).post('/api/v1/auth/verify').send(verifyBody);

    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBe('refresh-1');
  });
});
