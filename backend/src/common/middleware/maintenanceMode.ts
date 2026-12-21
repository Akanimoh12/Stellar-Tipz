import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { isWritesBlocked } from '../../modules/admin/maintenance.service.js';

/** Methods that never change state; always allowed through. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Seconds clients are told to wait before retrying a blocked write. */
const RETRY_AFTER_SECONDS = 60;

/** Path prefixes that stay writable so operators can sign in and end the maintenance. */
function exemptPrefixes(): string[] {
  return [
    '/health',
    `${env.API_BASE_PATH}/auth/`,
    `${env.API_BASE_PATH}/admin/config/maintenance`,
  ];
}

/**
 * Rejects every non-GET request with 503 while the Redis `maintenance.writes`
 * flag is set (issue #1922). Reads keep working. Authentication and the
 * maintenance toggle itself are exempt, otherwise operators could not turn it off.
 */
export async function maintenanceMode(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (READ_METHODS.has(req.method) || exemptPrefixes().some((p) => req.path.startsWith(p))) {
    next();
    return;
  }

  if (!(await isWritesBlocked())) {
    next();
    return;
  }

  res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
  res.status(503).json({
    error: {
      code: 'MAINTENANCE_MODE',
      message: 'The service is in maintenance mode; writes are temporarily disabled. Reads are unaffected.',
      requestId: req.id === undefined ? undefined : String(req.id),
    },
  });
}
