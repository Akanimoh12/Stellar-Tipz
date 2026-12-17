/**
 * Issue #1886 — per-key salted hashing and prefix-only API key display.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    apiKey: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  },
}));

import { prisma } from '../../db/prisma.js';
import {
  apiKeyPrefix,
  createApiKey,
  hashApiKeySecret,
  listApiKeys,
  rotateApiKey,
  verifyApiKey,
} from './apiKeys.service.js';

const USER = 'user_01';
const NOW = new Date('2026-12-17T00:00:00.000Z');

function baseKey(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key_01',
    scopes: ['read:tips'],
    expiresAt: null,
    lastUsedAt: null,
    lastUsedIp: null,
    usageCount: 0,
    createdById: USER,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('salted API keys (#1886)', () => {
  it('uses a per-key salt and derives a short prefix', () => {
    const first = hashApiKeySecret('secret', 'salt-one');
    const second = hashApiKeySecret('secret', 'salt-two');

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
    expect(hashApiKeySecret('secret')).toMatch(/^[0-9a-f]{64}$/);
    expect(apiKeyPrefix('abcdef1234567890')).toBe('tkz_abcdef123456');
  });

  it('stores only hash, salt and prefix at creation', async () => {
    vi.mocked(prisma.apiKey.create).mockResolvedValueOnce(baseKey() as never);

    const result = await createApiKey(USER, { scopes: ['read:tips'] });

    expect(prisma.apiKey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        hashedKey: expect.stringMatching(/^[0-9a-f]{64}$/),
        salt: expect.any(String),
        prefix: apiKeyPrefix(result.secret),
      }),
    });
    expect(result).not.toHaveProperty('hashedKey');
    expect(result).not.toHaveProperty('salt');
    expect(result.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(result.prefix).toBe(apiKeyPrefix(result.secret));
  });

  it('lists only the prefix, never hash or salt', async () => {
    vi.mocked(prisma.apiKey.findMany).mockResolvedValueOnce([
      baseKey({ prefix: 'tkz_abcdef123456', salt: 'salt', hashedKey: 'hash' }),
    ] as never);

    const result = await listApiKeys(USER);

    expect(result[0].prefix).toBe('tkz_abcdef123456');
    expect(result[0]).not.toHaveProperty('hashedKey');
    expect(result[0]).not.toHaveProperty('salt');
  });

  it('preserves the old salt and prefix through rotation', async () => {
    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(
      baseKey({
        hashedKey: 'old-hash',
        salt: 'old-salt',
        prefix: 'tkz_oldprefix123',
      }) as never,
    );
    vi.mocked(prisma.apiKey.update).mockResolvedValueOnce(baseKey() as never);

    await rotateApiKey(USER, 'key_01', { gracePeriodMinutes: 30 });

    expect(prisma.apiKey.update).toHaveBeenCalledWith({
      where: { id: 'key_01' },
      data: expect.objectContaining({
        previousHashedKey: 'old-hash',
        previousSalt: 'old-salt',
        previousPrefix: 'tkz_oldprefix123',
        salt: expect.any(String),
        prefix: expect.any(String),
      }),
    });
  });

  it('verifies a salted key by prefix lookup and constant-time hash comparison', async () => {
    const secret = 'a'.repeat(64);
    const salt = 'b'.repeat(32);
    const key = baseKey({
      prefix: apiKeyPrefix(secret),
      salt,
      hashedKey: hashApiKeySecret(secret, salt),
    });
    vi.mocked(prisma.apiKey.findFirst).mockResolvedValueOnce(key as never);
    vi.mocked(prisma.apiKey.update).mockResolvedValueOnce(key as never);

    const result = await verifyApiKey(secret);

    expect(prisma.apiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ prefix: apiKeyPrefix(secret) }) }),
    );
    expect(result.id).toBe('key_01');
    expect(result.prefix).toBe(apiKeyPrefix(secret));
  });

  it('rejects a secret that matches the prefix but not the salted hash', async () => {
    const secret = 'c'.repeat(64);
    vi.mocked(prisma.apiKey.findFirst).mockResolvedValueOnce(
      baseKey({
        prefix: apiKeyPrefix(secret),
        salt: 'different-salt',
        hashedKey: hashApiKeySecret(secret, 'another-salt'),
      }) as never,
    );

    await expect(verifyApiKey(secret)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('accepts the previous salted key inside the grace window', async () => {
    const oldSecret = 'd'.repeat(64);
    const oldSalt = 'e'.repeat(32);
    vi.mocked(prisma.apiKey.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        baseKey({
          previousPrefix: apiKeyPrefix(oldSecret),
          previousSalt: oldSalt,
          previousHashedKey: hashApiKeySecret(oldSecret, oldSalt),
          previousGraceExpiresAt: new Date(Date.now() + 60_000),
        }) as never,
      );
    vi.mocked(prisma.apiKey.update).mockResolvedValueOnce(baseKey() as never);

    await expect(verifyApiKey(oldSecret)).resolves.toMatchObject({ id: 'key_01' });
  });
});
