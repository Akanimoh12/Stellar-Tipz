import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLeaderboard } from './leaderboard.service.js';

const { mockGroupBy, mockFindMany, mockRedisGet, mockRedisSet } = vi.hoisted(() => ({
  mockGroupBy: vi.fn(),
  mockFindMany: vi.fn(),
  mockRedisGet: vi.fn(),
  mockRedisSet: vi.fn(),
}));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    tip: { groupBy: mockGroupBy },
    user: { findMany: mockFindMany },
  },
}));

vi.mock('../../db/redis.js', () => ({
  redis: { get: mockRedisGet, set: mockRedisSet },
}));

describe('getLeaderboard with a category', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisGet.mockResolvedValue(null);
    mockRedisSet.mockResolvedValue('OK');
    mockFindMany.mockResolvedValue([{ stellarAddress: 'GA1' }]);
    mockGroupBy.mockResolvedValue([]);
  });

  it('restricts ranked addresses to the selected category', async () => {
    const result = await getLeaderboard('all', 20, 0, 'music');

    expect(mockFindMany).toHaveBeenCalledWith({
      where: { category: 'music', deletedAt: null },
      select: { stellarAddress: true },
    });
    expect(mockGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ toAddress: { in: ['GA1'] } }),
      }),
    );
    expect(result.category).toBe('music');
  });

  it('caches the filtered response under a category-scoped key', async () => {
    await getLeaderboard('7d', 10, 0, 'music');

    expect(mockRedisSet).toHaveBeenCalledWith(
      'leaderboard:category:music:7d:10:0',
      expect.any(String),
      'EX',
      60,
    );
  });

  it('returns the cached response without querying the database', async () => {
    const cached = {
      data: [],
      window: 'all',
      category: 'music',
      pagination: { limit: 20, offset: 0, total: 0, hasMore: false },
    };
    mockRedisGet.mockResolvedValue(JSON.stringify(cached));

    expect(await getLeaderboard('all', 20, 0, 'music')).toEqual(cached);
    expect(mockGroupBy).not.toHaveBeenCalled();
  });
});
