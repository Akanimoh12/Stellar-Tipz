import { createHash } from 'node:crypto';
import { prisma } from '../../db/prisma.js';
import { cacheDelete, cacheGetJSON, cacheSetJSON } from '../../common/utils/cache.js';
import { ConflictError, NotFoundError } from '../../common/errors/AppError.js';
import { isUniqueConstraintViolation } from '../../common/utils/prisma-errors.js';

export const FLAGS_CACHE_KEY = 'flags:definitions';
export const FLAGS_CACHE_TTL_SECONDS = 60;

export interface FeatureFlagDefinition {
  key: string;
  description: string | null;
  enabled: boolean;
  rolloutPercentage: number;
  createdAt: string;
  updatedAt: string;
}

function toDefinition(row: {
  key: string;
  description: string | null;
  enabled: boolean;
  rolloutPercentage: number;
  createdAt: Date;
  updatedAt: Date;
}): FeatureFlagDefinition {
  return {
    key: row.key,
    description: row.description,
    enabled: row.enabled,
    rolloutPercentage: row.rolloutPercentage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Stable bucket in [0, 100) for a (flag, user) pair; the same user always lands in the same bucket. */
export function rolloutBucket(key: string, userId: string): number {
  const digest = createHash('sha256').update(`${key}:${userId}`).digest();
  return digest.readUInt32BE(0) % 100;
}

/**
 * Whether a flag is on for a user. Anonymous callers (no user id) only get flags
 * rolled out to everyone, since they cannot be bucketed consistently.
 */
export function isFlagEnabledForUser(
  flag: Pick<FeatureFlagDefinition, 'key' | 'enabled' | 'rolloutPercentage'>,
  userId?: string,
): boolean {
  if (!flag.enabled) return false;
  if (flag.rolloutPercentage >= 100) return true;
  if (flag.rolloutPercentage <= 0 || !userId) return false;
  return rolloutBucket(flag.key, userId) < flag.rolloutPercentage;
}

/** Flag definitions, cached for 60s in Redis (admin writes invalidate it immediately). */
async function loadDefinitions(): Promise<FeatureFlagDefinition[]> {
  const cached = await cacheGetJSON<FeatureFlagDefinition[]>(FLAGS_CACHE_KEY);
  if (cached) return cached;

  const rows = await prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });
  const definitions = rows.map(toDefinition);
  await cacheSetJSON(FLAGS_CACHE_KEY, definitions, FLAGS_CACHE_TTL_SECONDS);
  return definitions;
}

/** Flat `{ key: boolean }` map, the shape the frontend flag service consumes. */
export async function evaluateFlagsForUser(userId?: string): Promise<Record<string, boolean>> {
  const definitions = await loadDefinitions();
  return Object.fromEntries(definitions.map((flag) => [flag.key, isFlagEnabledForUser(flag, userId)]));
}

export async function listFlags(): Promise<FeatureFlagDefinition[]> {
  const rows = await prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });
  return rows.map(toDefinition);
}

export async function getFlag(key: string): Promise<FeatureFlagDefinition> {
  const row = await prisma.featureFlag.findUnique({ where: { key } });
  if (!row) throw new NotFoundError(`Feature flag "${key}" not found`);
  return toDefinition(row);
}

export async function createFlag(input: {
  key: string;
  description?: string;
  enabled: boolean;
  rolloutPercentage: number;
}): Promise<FeatureFlagDefinition> {
  try {
    const row = await prisma.featureFlag.create({ data: input });
    await cacheDelete(FLAGS_CACHE_KEY);
    return toDefinition(row);
  } catch (err) {
    if (isUniqueConstraintViolation(err)) {
      throw new ConflictError(`Feature flag "${input.key}" already exists`);
    }
    throw err;
  }
}

export async function updateFlag(
  key: string,
  patch: { description?: string | null; enabled?: boolean; rolloutPercentage?: number },
): Promise<FeatureFlagDefinition> {
  await getFlag(key);
  const row = await prisma.featureFlag.update({ where: { key }, data: patch });
  await cacheDelete(FLAGS_CACHE_KEY);
  return toDefinition(row);
}

export async function deleteFlag(key: string): Promise<void> {
  await getFlag(key);
  await prisma.featureFlag.delete({ where: { key } });
  await cacheDelete(FLAGS_CACHE_KEY);
}
