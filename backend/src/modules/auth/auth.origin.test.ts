/**
 * Issue #1884 — challenges must be bound to the requesting origin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockAuthChallenge, mockUser, mockRefreshToken, mockRedis } = vi.hoisted(() => ({
  mockAuthChallenge: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    deleteMany: vi.fn(),
    update: vi.fn(),
  },
  mockUser: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  mockRefreshToken: {
    create: vi.fn(),
  },
  mockRedis: {
    get: vi.fn(),
    incr: vi.fn(),
    expire: vi.fn(),
    setex: vi.fn(),
    del: vi.fn(),
  },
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
    AUTH_CHALLENGE_ALLOWED_ORIGINS: undefined,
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
  AUTH_DOMAIN,
  buildSignedMessage,
  createChallenge,
  normalizeOrigin,
  verifyChallenge,
} from '@/modules/auth/auth.service.js';

const ADDRESS = 'GBZXN7PIRZGNMHGA7MUUUF4GTDYMLY433Y5IVRA5OVZVIVX4VQE256HG';
const GOOD_ORIGIN = 'https://app.example';
const EVIL_ORIGIN = 'https://phish.example';
const NETWORK = 'TESTNET';

beforeEach(() => {
  vi.clearAllMocks();
  mockRedis.get.mockResolvedValue(null);
  mockRedis.incr.mockResolvedValue(1);
  mockVerifySignature.mockReturnValue(true);
  delete process.env.AUTH_CHALLENGE_ALLOWED_ORIGINS;
});

afterEach(() => {
  delete process.env.AUTH_CHALLENGE_ALLOWED_ORIGINS;
});

describe('origin-bound auth challenges (#1884)', () => {
  it('embeds the origin in the signed message and varies it per origin', () => {
    const expiresAt = new Date('2026-12-17T12:05:00.000Z');
    const message = buildSignedMessage(
      ADDRESS,
      'Test SDF Network ; September 2015',
      'nonce',
      expiresAt,
      GOOD_ORIGIN,
    );

    expect(message.startsWith(AUTH_DOMAIN)).toBe(true);
    expect(message).toContain(`Origin: ${GOOD_ORIGIN}`);
    expect(
      buildSignedMessage(
        ADDRESS,
        'Test SDF Network ; September 2015',
        'nonce',
        expiresAt,
        EVIL_ORIGIN,
      ),
    ).not.toBe(message);
  });

  it('canonicalises origins and rejects paths', () => {
    expect(normalizeOrigin(`${GOOD_ORIGIN}/`)).toBe(GOOD_ORIGIN);
    expect(normalizeOrigin('TIPZ.APP')).toBe('tipz.app');
    expect(() => normalizeOrigin(`${GOOD_ORIGIN}/login`)).toThrow();
  });

  it('stores and returns the requested origin on a new challenge', async () => {
    mockAuthChallenge.deleteMany.mockResolvedValue({ count: 0 });
    mockAuthChallenge.findFirst.mockResolvedValue(null);
    mockAuthChallenge.create.mockResolvedValue({ id: 'ch_1' });

    const result = await createChallenge(ADDRESS, NETWORK, '127.0.0.1', GOOD_ORIGIN);

    expect(mockAuthChallenge.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ origin: GOOD_ORIGIN, stellarAddress: ADDRESS }),
    });
    expect(result.origin).toBe(GOOD_ORIGIN);
  });

  it('rejects verification from a different origin', async () => {
    mockAuthChallenge.findUnique.mockResolvedValue({
      id: 'ch_1',
      stellarAddress: ADDRESS,
      challenge: 'nonce',
      network: NETWORK,
      origin: GOOD_ORIGIN,
      usedAt: null,
      expiresAt: new Date(Date.now() + 300_000),
    });

    await expect(
      verifyChallenge(ADDRESS, 'sig', 'nonce', NETWORK, '127.0.0.1', undefined, EVIL_ORIGIN),
    ).rejects.toThrow('Challenge origin mismatch');
    expect(mockVerifySignature).not.toHaveBeenCalled();
    expect(mockRedis.incr).toHaveBeenCalled();
  });

  it('verifies with the matching origin and signs the origin-bound message', async () => {
    const expiresAt = new Date(Date.now() + 300_000);
    mockAuthChallenge.findUnique.mockResolvedValue({
      id: 'ch_1',
      stellarAddress: ADDRESS,
      challenge: 'nonce',
      network: NETWORK,
      origin: GOOD_ORIGIN,
      usedAt: null,
      expiresAt,
    });
    mockAuthChallenge.update.mockResolvedValue({});
    mockUser.findUnique.mockResolvedValue({ id: 'user_1' });
    mockUser.upsert.mockResolvedValue({
      id: 'user_1',
      stellarAddress: ADDRESS,
      role: 'user',
      scopes: [],
    });
    mockRefreshToken.create.mockResolvedValue({});

    await verifyChallenge(
      ADDRESS,
      'sig',
      'nonce',
      NETWORK,
      '127.0.0.1',
      { device: 'test', ipAddress: '127.0.0.1' },
      GOOD_ORIGIN,
    );

    expect(mockVerifySignature).toHaveBeenCalledWith(
      ADDRESS,
      expect.stringContaining(`Origin: ${GOOD_ORIGIN}`),
      'sig',
    );
  });

  it('respects the optional configured origin allowlist', async () => {
    process.env.AUTH_CHALLENGE_ALLOWED_ORIGINS = 'https://tipz.app';

    await expect(
      createChallenge(ADDRESS, NETWORK, '127.0.0.1', EVIL_ORIGIN),
    ).rejects.toThrow('Origin is not allowed');
  });
});
