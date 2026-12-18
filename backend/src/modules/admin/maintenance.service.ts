/**
 * Maintenance mode for write routes (issue #1922).
 *
 * The flag lives in Redis (`maintenance:writes`) so every API instance sees a
 * toggle immediately. While it is set, the maintenance middleware answers
 * every non-GET request with 503 and reads stay available.
 */

import { redis } from '../../db/redis.js';
import { logger } from '../../common/utils/logger.js';
import { recordConfigChange } from './configAudit.service.js';
import type { ConfigChangeContext } from './config.types.js';

export const MAINTENANCE_WRITES_KEY = 'maintenance:writes';
export const MAINTENANCE_AUDIT_TARGET = 'maintenance.writes';

/**
 * Whether writes are currently blocked. Fails open: if Redis is unreachable
 * the API keeps accepting writes rather than rejecting all traffic.
 */
export async function isWritesBlocked(): Promise<boolean> {
  try {
    return (await redis.get(MAINTENANCE_WRITES_KEY)) === '1';
  } catch (err) {
    logger.warn({ err }, 'Maintenance flag unavailable; allowing writes');
    return false;
  }
}

/**
 * Turns the writes-blocked flag on or off and records the change in the
 * config audit log. If the audit row cannot be written the flag is rolled
 * back, so a toggle never takes effect without an audit entry.
 */
export async function setWritesBlocked(
  actorId: string,
  enabled: boolean,
  context: ConfigChangeContext,
): Promise<{ writesBlocked: boolean }> {
  const before = (await redis.get(MAINTENANCE_WRITES_KEY)) === '1';

  if (enabled) {
    await redis.set(MAINTENANCE_WRITES_KEY, '1');
  } else {
    await redis.del(MAINTENANCE_WRITES_KEY);
  }

  try {
    await recordConfigChange({
      actorId,
      action: enabled ? 'admin.config.maintenance.enable' : 'admin.config.maintenance.disable',
      target: MAINTENANCE_AUDIT_TARGET,
      before: { writesBlocked: before },
      after: { writesBlocked: enabled },
      context,
    });
  } catch (err) {
    if (before) {
      await redis.set(MAINTENANCE_WRITES_KEY, '1');
    } else {
      await redis.del(MAINTENANCE_WRITES_KEY);
    }
    throw err;
  }

  logger.warn({ actorId, enabled, reason: context.reason }, 'Maintenance mode for writes changed');
  return { writesBlocked: enabled };
}
