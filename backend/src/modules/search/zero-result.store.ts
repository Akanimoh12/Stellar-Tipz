import { redis } from '../../db/redis.js';

const KEY_PREFIX = 'search:zero-results:';
const TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Strips values that could identify a person or an account, then normalizes
 * the remainder. Returns null when nothing meaningful is left.
 */
export function normalizeQuery(query: string): string | null {
  const normalized = query
    .toLowerCase()
    .replace(/[\w.+-]+@[\w.-]+/g, '')
    .replace(/\bG[A-Z2-7]{56}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  return normalized.length >= 2 ? normalized : null;
}

function dayKey(date = new Date()): string {
  return `${KEY_PREFIX}${date.toISOString().slice(0, 10)}`;
}

/** Increments today's counter for a zero-result query. Never throws. */
export async function recordZeroResult(query: string): Promise<void> {
  const normalized = normalizeQuery(query);
  if (!normalized) return;

  const key = dayKey();
  await redis.hincrby(key, normalized, 1);
  await redis.expire(key, TTL_SECONDS);
}

export interface ZeroResultQuery {
  query: string;
  count: number;
}

/** Aggregates the daily Redis counters into the top zero-result queries. */
export async function getTopZeroResults(
  days = 7,
  limit = 50,
): Promise<ZeroResultQuery[]> {
  const counts = new Map<string, number>();

  for (let i = 0; i < days; i += 1) {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - i);
    const entries = await redis.hgetall(dayKey(date));
    for (const [query, rawCount] of Object.entries(entries)) {
      counts.set(query, (counts.get(query) ?? 0) + Number(rawCount));
    }
  }

  return [...counts.entries()]
    .map(([query, count]) => ({ query, count }))
    .sort((a, b) => b.count - a.count || a.query.localeCompare(b.query))
    .slice(0, limit);
}
