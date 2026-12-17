import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { logger } from '../utils/logger.js';

const POOL_CHECK_INTERVAL_MS = 30_000;

type SessionCount = { count: bigint };

/** Checks PostgreSQL sessions and warns before this process exhausts its pool. */
export async function checkDatabasePool(): Promise<void> {
  try {
    const rows = await prisma.$queryRaw<SessionCount[]>`
      SELECT COUNT(*)::bigint AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
    `;
    const sessions = Number(rows[0]?.count ?? 0);
    const utilization = sessions / env.DATABASE_POOL_SIZE;
    if (utilization >= env.DATABASE_POOL_ALERT_THRESHOLD) {
      logger.warn(
        { sessions, poolSize: env.DATABASE_POOL_SIZE, utilization },
        'Database connection pool is near its configured limit',
      );
    }
  } catch (error) {
    logger.warn({ error }, 'Unable to inspect database connection pool usage');
  }
}

export function startDatabasePoolMonitor(): () => void {
  const interval = setInterval(() => void checkDatabasePool(), POOL_CHECK_INTERVAL_MS);
  void checkDatabasePool();
  return () => clearInterval(interval);
}
