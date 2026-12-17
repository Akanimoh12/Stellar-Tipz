import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { SearchCreator } from './search.types.js';

const MIN_QUERY_LENGTH = 3;
const SIMILARITY_THRESHOLD = 0.2;

interface FuzzyRow {
  id: string;
  username: string | null;
  displayName: string | null;
  stellarAddress: string;
  imageUrl: string | null;
  bio: string | null;
}

/** Trigram matching needs a few characters to be meaningful. */
export function isFuzzyCandidate(query: string): boolean {
  return query.trim().length >= MIN_QUERY_LENGTH;
}

/**
 * Finds creators whose username or display name is similar to the query using
 * the pg_trgm GIN indexes added in migration 20261217120000. Results are
 * ranked by the best of the two similarity scores.
 */
export async function findSimilarCreators(
  query: string,
  limit: number,
  offset: number,
): Promise<{ data: SearchCreator[]; total: number }> {
  const score = (value: string) => Prisma.sql`GREATEST(
    similarity(COALESCE("username", ''), ${value}),
    similarity(COALESCE("displayName", ''), ${value})
  )`;

  const where = Prisma.sql`"deletedAt" IS NULL AND ${score(query)} > ${SIMILARITY_THRESHOLD}`;

  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<FuzzyRow[]>(Prisma.sql`
      SELECT "id", "username", "displayName", "stellarAddress", "imageUrl", "bio"
      FROM "User"
      WHERE ${where}
      ORDER BY ${score(query)} DESC, "username" ASC NULLS LAST
      LIMIT ${limit} OFFSET ${offset}
    `),
    prisma.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count FROM "User" WHERE ${where}
    `),
  ]);

  return {
    data: rows,
    total: Number(countRows[0]?.count ?? 0),
  };
}
