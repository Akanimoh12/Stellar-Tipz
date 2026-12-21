import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';
import { createSlowQueryMiddleware } from '../common/observability/slowQuery.js';
import { createPrismaTracingMiddleware, registerPrismaTracing } from '../common/observability/prismaTracing.js';
import { softDeleteMiddleware } from './softDelete.js';

function buildDatabaseUrl(rawUrl: string): string {
  const databaseUrl = new URL(rawUrl);
  databaseUrl.searchParams.set('connection_limit', String(env.DATABASE_POOL_SIZE));
  databaseUrl.searchParams.set('pool_timeout', String(env.DATABASE_POOL_TIMEOUT_SECONDS));
  databaseUrl.searchParams.set(
    'socket_timeout',
    String(Math.ceil(env.DATABASE_QUERY_TIMEOUT_MS / 1000)),
  );
  return databaseUrl.toString();
}

const primaryDatabaseUrl = buildDatabaseUrl(env.DATABASE_URL);

/** Singleton Prisma client. Import `prisma` everywhere you need DB access. */
export const prisma = new PrismaClient({
  datasources: { db: { url: primaryDatabaseUrl } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/**
 * Explicit opt-in client for admin, audit, privacy recovery, and reactivation
 * workflows that must inspect logically deleted rows. Do not use for public
 * or ordinary application reads.
 */
export const prismaIncludingDeleted = new PrismaClient({
  datasources: { db: { url: primaryDatabaseUrl } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/**
 * Read-only client for analytics/leaderboard queries (issue #1925). When
 * DATABASE_READ_URL is configured it points at a replica; otherwise it is the
 * same instance as `prisma`, so behaviour is unchanged.
 */
export const prismaRead: PrismaClient = env.DATABASE_READ_URL
  ? new PrismaClient({
      datasources: { db: { url: buildDatabaseUrl(env.DATABASE_READ_URL) } },
      log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    })
  : prisma;

prisma.$use(softDeleteMiddleware);
prismaIncludingDeleted.$use(softDeleteMiddleware);

function instrumentClient(client: PrismaClient): void {
  // Instrument slow queries. Queries slower than the configured threshold are
  // logged (with model/operation/duration/request id, never parameters) and
  // counted as a metric. See createSlowQueryMiddleware for the PII redaction.
  client.$use(
    createSlowQueryMiddleware({
      thresholdMs: env.SLOW_QUERY_THRESHOLD_MS,
      enabled: env.NODE_ENV !== 'test',
    }),
  );
  // Instrument database queries with OpenTelemetry spans (issue #1349)
  registerPrismaTracing(client);
}

instrumentClient(prisma);
instrumentClient(prismaIncludingDeleted);
if (prismaRead !== prisma) {
  instrumentClient(prismaRead);
}
