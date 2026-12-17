/**
 * Issue #1885 — per-address lockout after repeated failed verifications.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRedis, mockAuthChallenge, mockUser, mockRefreshToken } = vi.hoisted(() => ({
  mockRedis: {
    get: vi.fn(),
    incr: vi.fn(),
    expire: vi.fn(),
    setex: vi.fn(),
    del: vi.fn(),
  },
  mockAuthChallenge: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    deleteMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  mockUser: { findUnique: vi.fn(), upsert: vi.fn() },
  mockRefreshToken: { create: vi.fn() },
}));

vi.mock('@/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    API_BASE_PATH: '/api/v1',
    JWT_SECRET: 'test-secret-key-for-vitest',
    JWT_EXPIRES_IN: '15m',
    REFRESH_TOKEN_EXPIRES_IN: '7d',
    AUTH_CHALLENGE_TTL_SECONDS: 300,
    STELLAR_NETWORK: 'TESTNET',
    LOG_LEVEL: 'silent',
    AUTH_MAX_FAILED_VERIFICATIONS: 5,
    AUTH_VERIFICATION_LOCKOUT_SECONDS: 900,
  },
}));

vi.mock('@/db/prisma.js', () => ({
  prisma: {
    authChallenge: mockAuthChallenge,
    user: mockUser,
    refreshToken: mockRefreshToken,
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
      fn({
        authChallenge: mockAuthChallenge,
        user: mockUser,
        refreshToken: mockRefreshToken,
      }),
    ),
  },
}));

vi.mock('@/db/redis.js', () => ({ redis: mockRedis }));
vi.mock('@/common/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const mockVerifySignature = vi.fn();
vi.mock('@/modules/auth/signature.js', () => ({
  verifyEd25519Signature: (...args: unknown[]) => mockVerifySignature(...args),
}));

import {
  createChallenge,
  getVerificationLockout,
  recordFailedVerification,
  resetFailedVerifications,
  verifyChallenge,
} from '@/modules/auth/auth.service.js';

const ADDRESS = 'GBZXN7PIRZGNMHGA7MUUUF4GTDYMLY433Y5IVRA5OVZVIVX4VQE256HG';
const NETWORK = 'TESTNET';

function pendingChallenge(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ch_1',
    stellarAddress: ADDRESS,
    challenge: 'nonce',
    network: NETWORK,
    usedAt: null,
    expiresAt: new Date(Date.now() + 300_000),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRedis.get.mockResolvedValue(null);
  mockRedis.incr.mockResolvedValue(1);
  mockVerifySignature.mockReturnValue(false);
});

describe('failed verification lockout (#1885)', () => {
  it('locks the address after N failures and clears the counter', async () => {
    mockRedis.incr.mockResolvedValue(5);

    await recordFailedVerification(ADDRESS);

    expect(mockRedis.setex).toHaveBeenCalledWith(
      `authchallenge:lockout:${ADDRESS}`,
      900,
      expect.any(String),
    );
    expect(mockRedis.del).toHaveBeenCalledWith(`authchallenge:failedverify:${ADDRESS}`);
  });

  it('resets the counter and lockout on success', async () => {
    await resetFailedVerifications(ADDRESS);

    expect(mockRedis.del).toHaveBeenCalledWith(
      `authchallenge:failedverify:${ADDRESS}`,
      `authchallenge:lockout:${ADDRESS}`,
    );
  });

  it('reports the remaining cooldown from Redis', async () => {
    mockRedis.get.mockResolvedValue(String(Date.now() + 120_000));

    const lockout = await getVerificationLockout(ADDRESS);

    expect(lockout.locked).toBe(true);
    expect(lockout.retryAfterSeconds).toBeGreaterThan(100);
  });

  it('rejects a locked address with 429 details on verify and challenge', async () => {
    mockRedis.get.mockResolvedValue(String(Date.now() + 60_000));

    await expect(
      verifyChallenge(ADDRESS, 'sig', 'nonce', NETWORK),
    ).rejects.toMatchObject({
      statusCode: 429,
      details: expect.objectContaining({ reason: 'SIGNATURE_FAILURE_LOCKOUT' }),
    });
    await expect(createChallenge(ADDRESS, NETWORK)).rejects.toMatchObject({
      statusCode: 429,
    });
  });

  it('records a failure for an invalid signature', async () => {
    mockAuthChallenge.findUnique.mockResolvedValue(pendingChallenge());

    await expect(
      verifyChallenge(ADDRESS, 'bad-sig', 'nonce', NETWORK),
    ).rejects.toThrow('Invalid signature');

    expect(mockRedis.incr).toHaveBeenCalledWith(`authchallenge:failedverify:${ADDRESS}`);
  });

  it('clears failures after a valid signature', async () => {
    mockVerifySignature.mockReturnValue(true);
    mockAuthChallenge.findUnique.mockResolvedValue(pendingChallenge());
    mockAuthChallenge.update.mockResolvedValue({});
    mockUser.findUnique.mockResolvedValue({ id: 'user_1' });
    mockUser.upsert.mockResolvedValue({
      id: 'user_1',
      stellarAddress: ADDRESS,
      role: 'user',
      scopes: [],
    });
    mockRefreshToken.create.mockResolvedValue({});

    await verifyChallenge(ADDRESS, 'good-sig', 'nonce', NETWORK);

    expect(mockRedis.del).toHaveBeenCalledWith(
      `authchallenge:failedverify:${ADDRESS}`,
      `authchallenge:lockout:${ADDRESS}`,
    );
  });
});
