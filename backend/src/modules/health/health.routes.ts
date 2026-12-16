import { Router } from 'express';
import { prisma } from '../../db/prisma.js';
import { redis } from '../../db/redis.js';
import {
  createHealthService,
  HealthCheckError,
  type HealthDependencies,
  type HealthService,
} from './health.service.js';
import { rpcCall } from '../../common/stellar/rpcClient.js';
import { getIndexerReport } from '../../indexer/monitor.js';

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

const dependencies: HealthDependencies = {
  postgres: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  redis: async () => {
    await redis.ping();
  },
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
      res.status(result.status === 'pass' ? 200 : 503).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const healthRouter = createHealthRouter();
