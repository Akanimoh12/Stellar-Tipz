import { Router } from 'express';
import { prisma } from '../../db/prisma.js';
import { redis } from '../../db/redis.js';
import {
  createHealthService,
  HealthCheckDegraded,
  HealthCheckError,
  type HealthDependencies,
  type HealthService,
} from './health.service.js';
import { logger } from '../../common/utils/logger.js';
import { DEFAULT_RETRY_AFTER_SECONDS, setRetryAfter } from '../../common/utils/retryAfter.js';
import { rpcCall } from '../../common/stellar/rpcClient.js';
import { getIndexerReport } from '../../indexer/monitor.js';
import { config } from '../../config/index.js';

/**
 * Evaluates indexer lag against the chain head and configured thresholds
 * (issues #1258, #1749). Returns lag details when healthy, or throws a
 * HealthCheckError with those details when the indexer falls too far behind.
 */
export async function checkIndexerHealth(): Promise<Record<string, unknown>> {
  const report = await getIndexerReport();
  const details: Record<string, unknown> = {
    lagLedgers: report.lagLedgers,
    lagThresholdLedgers: report.lagThresholdLedgers,
    latestLedger: report.latestLedger,
    lastProcessedLedger: report.lastProcessedLedger,
    lagMs: report.lagMs,
    maxLagMs: report.maxLagMs,
    lastSyncedAt: report.lastSyncedAt,
    stalled: report.stalled,
  };

  if (!report.healthy) {
    const reasons: string[] = [];
    if (report.lagLedgers > report.lagThresholdLedgers) {
      reasons.push(
        `lag ${report.lagLedgers} ledgers exceeds threshold ${report.lagThresholdLedgers}`,
      );
    }
    if (report.lagMs !== null && report.lagMs > report.maxLagMs) {
      reasons.push(`last sync ${report.lagMs}ms ago exceeds threshold ${report.maxLagMs}ms`);
    }
    if (report.stalled) {
      reasons.push('cursor stalled');
    }
    const summary = reasons.length > 0 ? reasons.join('; ') : `lag ${report.lagLedgers} ledgers`;
    throw new HealthCheckError(`Indexer unhealthy: ${summary}`, details);
  }

  return details;
}

type RedisProbe = {
  ping: () => Promise<unknown>;
  info: (section: string) => Promise<string>;
};

export type RedisHealthThresholds = {
  latencyDegradedMs: number;
  memoryDegradedRatio: number;
};

function parseInfoNumber(info: string, key: string): number | null {
  const match = new RegExp(`^${key}:(\\d+)`, 'm').exec(info);
  return match ? Number(match[1]) : null;
}

/**
 * Measures Redis PING latency and the used/max memory ratio (issue #1937).
 * Returns details when healthy and a {@link HealthCheckDegraded} when latency or
 * memory pressure exceed the thresholds. Memory ratio is skipped when Redis has
 * no `maxmemory` limit, since the ratio is undefined.
 */
export async function checkRedisHealth(
  client: RedisProbe = redis,
  thresholds: RedisHealthThresholds = {
    latencyDegradedMs: config.health.redisLatencyDegradedMs,
    memoryDegradedRatio: config.health.redisMemoryDegradedRatio,
  },
): Promise<Record<string, unknown> | HealthCheckDegraded> {
  const startedAt = Date.now();
  await client.ping();
  const latencyMs = Date.now() - startedAt;

  let memoryRatio: number | null = null;
  try {
    const info = await client.info('memory');
    const used = parseInfoNumber(info, 'used_memory');
    const max = parseInfoNumber(info, 'maxmemory');
    if (used !== null && max !== null && max > 0) {
      memoryRatio = Number((used / max).toFixed(4));
    }
  } catch (err) {
    // INFO can be disabled on managed Redis; latency alone still gives a signal.
    logger.debug({ err }, 'Redis INFO memory unavailable for health check');
  }

  const details: Record<string, unknown> = {
    latencyMs,
    latencyDegradedMs: thresholds.latencyDegradedMs,
    memoryRatio,
    memoryDegradedRatio: thresholds.memoryDegradedRatio,
  };

  const reasons: string[] = [];
  if (latencyMs > thresholds.latencyDegradedMs) {
    reasons.push(`PING latency ${latencyMs}ms exceeds ${thresholds.latencyDegradedMs}ms`);
  }
  if (memoryRatio !== null && memoryRatio > thresholds.memoryDegradedRatio) {
    reasons.push(`memory usage ${memoryRatio} exceeds ${thresholds.memoryDegradedRatio}`);
  }

  return reasons.length > 0
    ? new HealthCheckDegraded(`Redis degraded: ${reasons.join('; ')}`, details)
    : details;
}

const dependencies: HealthDependencies = {
  postgres: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  redis: () => checkRedisHealth(),
  'soroban-rpc': async () => {
    const health = await rpcCall((server) => server.getHealth(), {
      operationName: 'getHealth',
    });
    if ((health as { status: string }).status !== 'healthy') throw new Error('Soroban RPC reported an unhealthy status');
  },
  // Indexer readiness (issues #1258, #1749): the API serves stale data when
  // the indexer lags behind the chain head, so readiness must reflect that.
  indexer: checkIndexerHealth,
};

const defaultHealthService = createHealthService(dependencies);

/** Creates the health router; an injectable service keeps dependency failures testable. */
export function createHealthRouter(service: HealthService = defaultHealthService): Router {
  const router = Router();

  // Dedicated liveness endpoint for orchestrator probes (refs #1641)
  router.get('/live', (_req, res) => {
    res.json(service.getLiveStatus());
  });

  // Dedicated readiness probe and backwards-compatible /health endpoint (refs #1641)
  router.get(['/', '/ready'], async (_req, res, next) => {
    try {
      const result = await service.getReadyStatus();
      // `degraded` stays 200: the instance still serves traffic, so it must not be pulled.
      if (result.status === 'fail') setRetryAfter(res, DEFAULT_RETRY_AFTER_SECONDS[503]);
      res.status(result.status === 'fail' ? 503 : 200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const healthRouter = createHealthRouter();
