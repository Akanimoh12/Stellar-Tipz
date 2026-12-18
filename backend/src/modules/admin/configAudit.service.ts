/**
 * Structured audit trail for admin config changes (issue #1923).
 *
 * Every config mutation — contract parameters and the maintenance flag —
 * writes one ConfigAuditLog row recording the actor, the before/after values,
 * the client IP and the operator's reason.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../common/utils/logger.js';
import type { ConfigAuditEntry, ConfigChangeContext } from './config.types.js';

export interface RecordConfigChangeInput {
  actorId: string;
  action: string;
  target: string;
  /** Omit to default to the `after` of the last recorded change to the same target. */
  before?: unknown;
  after: unknown;
  context: ConfigChangeContext;
  result?: string;
  txHash?: string | null;
}

type ConfigAuditRow = {
  id: string;
  actorId: string;
  action: string;
  target: string;
  before: Prisma.JsonValue;
  after: Prisma.JsonValue;
  ipAddress: string | null;
  reason: string;
  result: string;
  txHash: string | null;
  createdAt: Date;
};

function toEntry(row: ConfigAuditRow): ConfigAuditEntry {
  return {
    id: row.id,
    actorId: row.actorId,
    action: row.action,
    target: row.target,
    before: row.before,
    after: row.after,
    ipAddress: row.ipAddress,
    reason: row.reason,
    result: row.result,
    txHash: row.txHash,
    createdAt: row.createdAt,
  };
}

/** The value a target held after its most recent recorded change, or null if never changed. */
async function lastKnownValue(target: string): Promise<Prisma.JsonValue> {
  const last = await prisma.configAuditLog.findFirst({
    where: { target, result: { in: ['applied', 'submitted'] } },
    orderBy: { createdAt: 'desc' },
    select: { after: true },
  });
  return last?.after ?? null;
}

/** Prisma rejects a bare null for a Json column; it needs the JsonNull sentinel. */
const toJson = (value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull =>
  value === undefined || value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);

/**
 * Writes the audit row for one config change attempt.
 *
 * Callers on a mutation path decide whether a failed write may abort the
 * mutation: maintenance toggles let the error propagate (no change without an
 * audit entry), whereas an already-broadcast contract transaction logs it.
 */
export async function recordConfigChange(input: RecordConfigChangeInput): Promise<ConfigAuditEntry> {
  const before = input.before !== undefined ? input.before : await lastKnownValue(input.target);

  const row = await prisma.configAuditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      target: input.target,
      before: toJson(before),
      after: toJson(input.after),
      ipAddress: input.context.ipAddress ?? null,
      reason: input.context.reason,
      result: input.result ?? 'applied',
      txHash: input.txHash ?? null,
    },
  });

  logger.info(
    { actorId: input.actorId, action: input.action, target: input.target, result: row.result },
    'Config change audited',
  );
  return toEntry(row);
}

export interface ConfigAuditQuery {
  limit: number;
  offset: number;
  action?: string;
  actorId?: string;
  target?: string;
  from?: Date;
  to?: Date;
}

/** Lists config audit entries newest-first with optional filters. */
export async function listConfigAuditLogs(query: ConfigAuditQuery): Promise<ConfigAuditEntry[]> {
  const where: Prisma.ConfigAuditLogWhereInput = {};
  if (query.action) where.action = query.action;
  if (query.actorId) where.actorId = query.actorId;
  if (query.target) where.target = query.target;
  if (query.from || query.to) {
    where.createdAt = { ...(query.from && { gte: query.from }), ...(query.to && { lte: query.to }) };
  }

  const rows = await prisma.configAuditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    skip: query.offset,
    take: query.limit,
  });
  return rows.map(toEntry);
}
