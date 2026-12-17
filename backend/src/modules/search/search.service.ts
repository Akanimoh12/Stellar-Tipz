import { prisma } from '../../db/prisma.js';
import { findSimilarCreators, isFuzzyCandidate } from './search.fuzzy.js';
import { serializeCreator } from './search.serializer.js';
import { recordZeroResult } from './zero-result.store.js';
import type { SearchCreatorsResponse } from './search.types.js';

/**
 * Searches creators by name or username using case-insensitive partial matching.
 * Returns paginated results ordered by relevance (username match first, then displayName).
 */
export async function searchCreators(
  query: string,
  limit: number,
  offset: number,
  highlight = false,
): Promise<SearchCreatorsResponse> {
  const where = {
    deletedAt: null,
    OR: [
      { username: { contains: query, mode: 'insensitive' as const } },
      { displayName: { contains: query, mode: 'insensitive' as const } },
    ],
  };

  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        username: true,
        displayName: true,
        stellarAddress: true,
        imageUrl: true,
        bio: true,
      },
      orderBy: [
        { username: 'asc' },
        { displayName: 'asc' },
      ],
      take: limit,
      skip: offset,
    }),
    prisma.user.count({ where }),
  ]);

  // Exact/substring matches win. If a typo returned nothing, fall back to
  // trigram similarity so `akanmoh` still finds `akanimoh`.
  if (rows.length === 0 && total === 0) {
    if (isFuzzyCandidate(query)) {
      const fuzzy = await findSimilarCreators(query, limit, offset);
      if (fuzzy.total === 0) {
        void recordZeroResult(query).catch(() => {
          // Analytics must never break a search request.
        });
      }
      return {
        data: fuzzy.data.map((row) => serializeCreator(row, query, highlight)),
        pagination: {
          limit,
          offset,
          total: fuzzy.total,
          hasMore: offset + fuzzy.data.length < fuzzy.total,
        },
      };
    }

    void recordZeroResult(query).catch(() => {
      // Analytics must never break a search request.
    });
  }

  return {
    data: rows.map((row) => serializeCreator(row, query, highlight)),
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + rows.length < total,
    },
  };
}
