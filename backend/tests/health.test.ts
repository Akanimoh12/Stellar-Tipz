import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetIndexerReport = vi.hoisted(() => vi.fn());

vi.mock('../src/indexer/monitor.js', () => ({
  getIndexerReport: mockGetIndexerReport,
}));

vi.mock('../src/db/prisma.js', () => ({
  prisma: { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) },
}));

vi.mock('../src/db/redis.js', () => ({
  redis: { ping: vi.fn().mockResolvedValue('PONG') },
}));

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stellar/stellar-sdk')>();
  return {
    ...actual,
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: vi.fn(() => ({
        getHealth: vi.fn().mockResolvedValue({ status: 'healthy' }),
      })),
    },
  };
});

// If this middleware runs, the liveness tests fail. Health routes must be mounted before it.
vi.mock('../src/common/middleware/rateLimiter.js', () => {
  const passThrough = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    createRateLimiter: () => passThrough,
    globalRateLimiter: (_req: unknown, res: { status: (code: number) => unknown }) => res.status(500),
    mutationRateLimiter: passThrough,
    authRateLimiter: passThrough,
    ipfsUploadRateLimiter: passThrough,
    searchRateLimiter: passThrough,
  };
});

import { createApp } from '../src/app.js';
import { SorobanRpc } from '@stellar/stellar-sdk';
import { prisma } from '../src/db/prisma.js';
import { redis } from '../src/db/redis.js';
import {
  checkIndexerHealth,
  checkRedisHealth,
  createHealthRouter,
} from '../src/modules/health/health.routes.js';
import {
  createHealthService,
  HealthCheckDegraded,
  type DependencyName,
  type HealthDependencies,
} from '../src/modules/health/health.service.js';

function makeIndexerReport(overrides: Record<string, unknown> = {}) {
  return {
    lagLedgers: 2,
    lagThresholdLedgers: 50,
    latestLedger: 1000,
    lastProcessedLedger: 998,
    lagMs: 1_500,
    maxLagMs: 300_000,
    lastSyncedAt: '2026-08-26T00:00:00.000Z',
    stalled: false,
    lastTickProcessed: 5,
    eventsProcessedTotal: 100,
    errorsTotal: 0,
    reorgsTotal: 0,
    lastReorg: null,
    healthy: true,
    ...overrides,
  };
}

function healthyDependencies(): HealthDependencies {
  return {
    postgres: vi.fn().mockResolvedValue(undefined),
    redis: vi.fn().mockResolvedValue(undefined),
    'soroban-rpc': vi.fn().mockResolvedValue(undefined),
    indexer: vi.fn().mockResolvedValue({
      lagLedgers: 2,
      lagThresholdLedgers: 50,
      latestLedger: 1000,
      lastProcessedLedger: 998,
      lagMs: 1_500,
      maxLagMs: 300_000,
      lastSyncedAt: '2026-08-26T00:00:00.000Z',
      stalled: false,
    }),
  };
}

function buildHealthApp(
  dependencies: HealthDependencies,
  options: { checkTimeoutMs?: number; cacheTtlMs?: number } = {},
) {
  const app = express();
  app.use('/health', createHealthRouter(createHealthService(dependencies, options)));
  return request(app);
}

describe('health endpoints', () => {
  beforeEach(() => {
    mockGetIndexerReport.mockReset();
    mockGetIndexerReport.mockResolvedValue(makeIndexerReport());
  });

  it('keeps GET /health/live cheap and independent of dependency-backed middleware', async () => {
    const response = await request(createApp()).get('/health/live');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'pass', checks: [] });
    expect(response.body.timestamp).toEqual(expect.any(String));
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
    expect(SorobanRpc.Server).not.toHaveBeenCalled();
  });

  it('makes GET /health a backwards-compatible alias for readiness', async () => {
    const response = await request(createApp()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('pass');
    expect(response.body.checks).toHaveLength(4);
  });

  it('returns valid JSON content type', async () => {
    const response = await request(createApp()).get('/health');
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });

  it('returns ISO timestamp', async () => {
    const response = await request(createApp()).get('/health');
    expect(response.body.timestamp).toBeDefined();
    expect(() => new Date(response.body.timestamp)).not.toThrow();
    const date = new Date(response.body.timestamp);
    expect(date.toISOString()).toBe(response.body.timestamp);
  });

  it('handles multiple concurrent requests', async () => {
    const app = createApp();
    const requests = Array(5)
      .fill(null)
      .map(() => request(app).get('/health'));
    const responses = await Promise.all(requests);
    responses.forEach((res) => {
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('pass');
    });
  });

  it('prevents the legacy GET /health probe from false-positive readiness', async () => {
    const dependencies = healthyDependencies();
    dependencies.postgres = vi.fn().mockRejectedValue(new Error('database down'));

    const response = await buildHealthApp(dependencies).get('/health');

    expect(response.status).toBe(503);
    expect(response.body.checks).toContainEqual(
      expect.objectContaining({ name: 'postgres', status: 'fail' }),
    );
  });

  it('returns 200 when every required dependency is ready', async () => {
    const dependencies = healthyDependencies();
    const response = await buildHealthApp(dependencies).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('pass');
    expect(response.body.checks).toEqual([
      expect.objectContaining({ name: 'postgres', status: 'pass' }),
      expect.objectContaining({ name: 'redis', status: 'pass' }),
      expect.objectContaining({ name: 'soroban-rpc', status: 'pass' }),
      expect.objectContaining({
        name: 'indexer',
        status: 'pass',
        details: expect.objectContaining({ lagLedgers: 2, lagThresholdLedgers: 50 }),
      }),
    ]);
  });

  it.each<DependencyName>(['postgres', 'redis', 'soroban-rpc', 'indexer'])(
    'returns 503 and names %s when it is unavailable',
    async (failedDependency) => {
      const dependencies = healthyDependencies();
      dependencies[failedDependency] = vi.fn().mockRejectedValue(new Error('connection refused'));

      const response = await buildHealthApp(dependencies).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body.status).toBe('fail');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: failedDependency,
          status: 'fail',
          message: `${failedDependency} is unavailable`,
        }),
      );
    },
  );

  it('fails a dependency that exceeds its individual timeout', async () => {
    const dependencies = healthyDependencies();
    dependencies.redis = vi.fn(() => new Promise(() => undefined));

    const response = await buildHealthApp(dependencies, { checkTimeoutMs: 10 }).get(
      '/health/ready',
    );

    expect(response.status).toBe(503);
    expect(response.body.checks).toContainEqual(
      expect.objectContaining({
        name: 'redis',
        status: 'fail',
        message: 'redis timed out after 10ms',
      }),
    );
  });

  it('briefly caches readiness results to protect dependencies from probe load', async () => {
    const dependencies = healthyDependencies();
    const agent = buildHealthApp(dependencies, { cacheTtlMs: 5_000 });

    const first = await agent.get('/health/ready');
    const second = await agent.get('/health/ready');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(dependencies.postgres).toHaveBeenCalledTimes(1);
    expect(dependencies.redis).toHaveBeenCalledTimes(1);
    expect(dependencies['soroban-rpc']).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent readiness probes before a result is cached', async () => {
    let releasePostgres!: () => void;
    const pendingPostgres = new Promise<void>((resolve) => {
      releasePostgres = resolve;
    });
    const dependencies = healthyDependencies();
    dependencies.postgres = vi.fn(() => pendingPostgres);
    const service = createHealthService(dependencies);

    const first = service.getReadyStatus();
    const second = service.getReadyStatus();
    releasePostgres();
    await Promise.all([first, second]);

    expect(dependencies.postgres).toHaveBeenCalledTimes(1);
    expect(dependencies.redis).toHaveBeenCalledTimes(1);
    expect(dependencies['soroban-rpc']).toHaveBeenCalledTimes(1);
    expect(dependencies.indexer).toHaveBeenCalledTimes(1);
  });

  describe('indexer lag detection (#1749)', () => {
    it('reports healthy with lag details when indexer is within thresholds', async () => {
      mockGetIndexerReport.mockResolvedValueOnce(
        makeIndexerReport({ lagLedgers: 10, latestLedger: 2000, lastProcessedLedger: 1990 }),
      );
      const dependencies = healthyDependencies();
      dependencies.indexer = checkIndexerHealth;

      const response = await buildHealthApp(dependencies).get('/health/ready');

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('pass');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: 'indexer',
          status: 'pass',
          details: expect.objectContaining({
            lagLedgers: 10,
            lagThresholdLedgers: 50,
            latestLedger: 2000,
            lastProcessedLedger: 1990,
            stalled: false,
          }),
        }),
      );
    });

    it('returns 503 with lag details when ledger lag exceeds threshold', async () => {
      mockGetIndexerReport.mockResolvedValueOnce(
        makeIndexerReport({
          lagLedgers: 120,
          lagThresholdLedgers: 50,
          latestLedger: 2000,
          lastProcessedLedger: 1880,
          healthy: false,
        }),
      );
      const dependencies = healthyDependencies();
      dependencies.indexer = checkIndexerHealth;

      const response = await buildHealthApp(dependencies).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body.status).toBe('fail');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: 'indexer',
          status: 'fail',
          message: expect.stringContaining('lag 120 ledgers exceeds threshold 50'),
          details: expect.objectContaining({
            lagLedgers: 120,
            lagThresholdLedgers: 50,
            latestLedger: 2000,
            lastProcessedLedger: 1880,
          }),
        }),
      );
    });

    it('returns 503 when time since last indexer sync exceeds maxLagMs', async () => {
      mockGetIndexerReport.mockResolvedValueOnce(
        makeIndexerReport({
          lagLedgers: 5,
          lagMs: 600_000,
          maxLagMs: 300_000,
          healthy: false,
        }),
      );
      const dependencies = healthyDependencies();
      dependencies.indexer = checkIndexerHealth;

      const response = await buildHealthApp(dependencies).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body.status).toBe('fail');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: 'indexer',
          status: 'fail',
          message: expect.stringContaining('last sync 600000ms ago exceeds threshold 300000ms'),
          details: expect.objectContaining({
            lagMs: 600_000,
            maxLagMs: 300_000,
          }),
        }),
      );
    });

    it('returns 503 when the indexer cursor is stalled', async () => {
      mockGetIndexerReport.mockResolvedValueOnce(
        makeIndexerReport({
          lagLedgers: 0,
          stalled: true,
          healthy: false,
        }),
      );
      const dependencies = healthyDependencies();
      dependencies.indexer = checkIndexerHealth;

      const response = await buildHealthApp(dependencies).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body.status).toBe('fail');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: 'indexer',
          status: 'fail',
          message: expect.stringContaining('cursor stalled'),
          details: expect.objectContaining({ stalled: true }),
        }),
      );
    });
  });

  describe('redis latency and memory (#1937)', () => {
    const thresholds = { latencyDegradedMs: 100, memoryDegradedRatio: 0.8 };
    const memoryInfo = (used: number, max: number) =>
      `# Memory\r\nused_memory:${used}\r\nmaxmemory:${max}\r\n`;

    it('passes with latency and memory details when Redis is healthy', async () => {
      const client = {
        ping: vi.fn().mockResolvedValue('PONG'),
        info: vi.fn().mockResolvedValue(memoryInfo(500, 1000)),
      };

      const result = await checkRedisHealth(client, thresholds);

      expect(result).not.toBeInstanceOf(HealthCheckDegraded);
      expect(result).toMatchObject({ memoryRatio: 0.5, latencyDegradedMs: 100 });
    });

    it('reports degraded under a simulated slow Redis', async () => {
      vi.useFakeTimers();
      try {
        const client = {
          ping: vi.fn(() => new Promise((resolve) => setTimeout(() => resolve('PONG'), 2_000))),
          info: vi.fn().mockResolvedValue(memoryInfo(100, 1000)),
        };

        const pending = checkRedisHealth(client, thresholds);
        await vi.advanceTimersByTimeAsync(2_000);
        const result = await pending;

        expect(result).toBeInstanceOf(HealthCheckDegraded);
        expect((result as HealthCheckDegraded).message).toMatch(/PING latency/);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reports degraded when used memory ratio exceeds the threshold', async () => {
      const client = {
        ping: vi.fn().mockResolvedValue('PONG'),
        info: vi.fn().mockResolvedValue(memoryInfo(900, 1000)),
      };

      const result = await checkRedisHealth(client, thresholds);

      expect(result).toBeInstanceOf(HealthCheckDegraded);
      expect((result as HealthCheckDegraded).message).toMatch(/memory usage 0.9/);
    });

    it('ignores the memory ratio when Redis has no maxmemory limit', async () => {
      const client = {
        ping: vi.fn().mockResolvedValue('PONG'),
        info: vi.fn().mockResolvedValue(memoryInfo(900, 0)),
      };

      const result = await checkRedisHealth(client, thresholds);

      expect(result).toMatchObject({ memoryRatio: null });
    });

    it('still evaluates latency when INFO is unavailable', async () => {
      const client = {
        ping: vi.fn().mockResolvedValue('PONG'),
        info: vi.fn().mockRejectedValue(new Error('NOPERM')),
      };

      const result = await checkRedisHealth(client, thresholds);

      expect(result).toMatchObject({ memoryRatio: null });
    });

    it('surfaces degraded readiness as HTTP 200 with the degraded check', async () => {
      const dependencies = healthyDependencies();
      dependencies.redis = vi
        .fn()
        .mockResolvedValue(new HealthCheckDegraded('Redis degraded: slow', { latencyMs: 2000 }));

      const response = await buildHealthApp(dependencies, { cacheTtlMs: 0 }).get('/health/ready');

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('degraded');
      expect(response.body.checks).toContainEqual(
        expect.objectContaining({
          name: 'redis',
          status: 'degraded',
          message: 'Redis degraded: slow',
          details: { latencyMs: 2000 },
        }),
      );
    });

    it('lets a hard failure outrank a degraded check', async () => {
      const dependencies = healthyDependencies();
      dependencies.redis = vi.fn().mockResolvedValue(new HealthCheckDegraded('slow'));
      dependencies.postgres = vi.fn().mockRejectedValue(new Error('down'));

      const response = await buildHealthApp(dependencies, { cacheTtlMs: 0 }).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body.status).toBe('fail');
    });
  });

  describe('error handling', () => {
    it('returns 404 for non-existent routes', async () => {
      const app = createApp();
      const res = await request(app).get('/health/invalid');
      expect(res.status).toBe(404);
    });

    it('rejects POST requests to health endpoint', async () => {
      const app = createApp();
      const res = await request(app).post('/health');
      expect(res.status).toBe(404);
    });

    it('rejects PUT requests to health endpoint', async () => {
      const app = createApp();
      const res = await request(app).put('/health');
      expect(res.status).toBe(404);
    });

    it('rejects DELETE requests to health endpoint', async () => {
      const app = createApp();
      const res = await request(app).delete('/health');
      expect(res.status).toBe(404);
    });
  });
});
