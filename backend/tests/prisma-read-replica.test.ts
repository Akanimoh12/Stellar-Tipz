import { describe, expect, it, vi, beforeEach } from 'vitest';

const prismaCtor = vi.fn().mockImplementation((args: any) => ({
  args,
  $use: vi.fn(),
  $connect: vi.fn(),
  $disconnect: vi.fn(),
}));

vi.mock('@prisma/client', () => ({ PrismaClient: prismaCtor }));
vi.mock('../src/common/observability/slowQuery.js', () => ({ createSlowQueryMiddleware: () => vi.fn() }));
vi.mock('../src/common/observability/prismaTracing.js', () => ({ registerPrismaTracing: vi.fn() }));
vi.mock('../src/db/softDelete.js', () => ({ softDeleteMiddleware: vi.fn() }));

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@primary:5432/app?schema=public',
  DATABASE_READ_URL: undefined as string | undefined,
  DATABASE_POOL_SIZE: 10,
  DATABASE_POOL_TIMEOUT_SECONDS: 10,
  DATABASE_QUERY_TIMEOUT_MS: 30000,
  SLOW_QUERY_THRESHOLD_MS: 1000,
};

describe('prisma read replica (issue #1925)', () => {
  beforeEach(() => {
    vi.resetModules();
    prismaCtor.mockClear();
  });

  it('falls back to primary client when DATABASE_READ_URL is unset', async () => {
    vi.doMock('../src/config/env.js', () => ({ env: { ...baseEnv } }));
    const mod = await import('../src/db/prisma.js');
    expect(mod.prismaRead).toBe(mod.prisma);
    expect(prismaCtor).toHaveBeenCalledTimes(2); // prisma + prismaIncludingDeleted
  });

  it('creates a dedicated read client when DATABASE_READ_URL is configured', async () => {
    vi.doMock('../src/config/env.js', () => ({
      env: { ...baseEnv, DATABASE_READ_URL: 'postgresql://user:pass@replica:5432/app?schema=public' },
    }));
    const mod = await import('../src/db/prisma.js');
    expect(mod.prismaRead).not.toBe(mod.prisma);
    expect(prismaCtor).toHaveBeenCalledTimes(3);

    const readArgs = prismaCtor.mock.calls[2][0];
    expect(readArgs.datasources.db.url).toContain('replica:5432');
    expect(readArgs.datasources.db.url).toContain('connection_limit=10');
  });
});
