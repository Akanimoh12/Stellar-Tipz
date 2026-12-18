import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Worker } from 'bullmq';
import { refreshAllXMetrics, runXMetricsRefreshJob } from './xMetricsRefresh.worker.js';
import { XRateLimitError } from '../modules/x/x.rate-limit.js';

const { mockFindMany, mockFetchXMetrics } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockFetchXMetrics: vi.fn(),
}));

vi.mock('../db/prisma.js', () => ({
  prisma: {
    xAccount: {
      findMany: mockFindMany,
    },
    $disconnect: vi.fn(),
  },
}));

vi.mock('../modules/x/x.service.js', () => ({
  fetchXMetrics: mockFetchXMetrics,
}));

describe('refreshAllXMetrics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns zero counts when no accounts exist', async () => {
    mockFindMany.mockResolvedValue([]);

    const result = await refreshAllXMetrics();

    expect(result).toEqual({ processed: 0, failed: 0 });
    expect(mockFindMany).toHaveBeenCalledWith({
      where: { status: 'CONNECTED' },
      select: { handle: true },
    });
    expect(mockFetchXMetrics).not.toHaveBeenCalled();
  });

  it('refreshes all known accounts', async () => {
    mockFindMany.mockResolvedValue([{ handle: 'a' }, { handle: 'b' }, { handle: 'c' }]);
    mockFetchXMetrics.mockResolvedValue(undefined);

    const result = await refreshAllXMetrics();

    expect(result).toEqual({ processed: 3, failed: 0 });
    expect(mockFetchXMetrics).toHaveBeenCalledTimes(3);
    expect(mockFetchXMetrics).toHaveBeenCalledWith('a', { useFallback: false });
    expect(mockFetchXMetrics).toHaveBeenCalledWith('b', { useFallback: false });
    expect(mockFetchXMetrics).toHaveBeenCalledWith('c', { useFallback: false });
  });

  it('continues processing when an individual refresh fails', async () => {
    mockFindMany.mockResolvedValue([{ handle: 'a' }, { handle: 'b' }, { handle: 'c' }]);
    mockFetchXMetrics
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('rate limited'))
      .mockResolvedValueOnce(undefined);

    const result = await refreshAllXMetrics();

    expect(result).toEqual({ processed: 2, failed: 1 });
    expect(mockFetchXMetrics).toHaveBeenCalledTimes(3);
  });

  it('stops at the first 429 and reports when the quota resets (#1932)', async () => {
    const resetAt = new Date(Date.now() + 600_000);
    mockFindMany.mockResolvedValue([{ handle: 'a' }, { handle: 'b' }, { handle: 'c' }]);
    mockFetchXMetrics
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new XRateLimitError('limited', resetAt));

    const result = await refreshAllXMetrics();

    expect(result).toEqual({ processed: 1, failed: 0, rateLimitedUntil: resetAt });
    expect(mockFetchXMetrics).toHaveBeenCalledTimes(2);
  });

  it('assumes a full rate-limit window when X sends no reset time', async () => {
    mockFindMany.mockResolvedValue([{ handle: 'a' }]);
    mockFetchXMetrics.mockRejectedValueOnce(new XRateLimitError('limited', null));

    const result = await refreshAllXMetrics();

    expect(result.rateLimitedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
  });
});

describe('runXMetricsRefreshJob', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pauses the queue until the reset and hands the job back after a 429', async () => {
    const resetAt = new Date(Date.now() + 600_000);
    mockFindMany.mockResolvedValue([{ handle: 'a' }]);
    mockFetchXMetrics.mockRejectedValueOnce(new XRateLimitError('limited', resetAt));
    const delayQueue = vi.fn().mockResolvedValue(undefined);

    await expect(runXMetricsRefreshJob(delayQueue)).rejects.toThrow(Worker.RateLimitError());

    expect(delayQueue).toHaveBeenCalledTimes(1);
    const delayMs = delayQueue.mock.calls[0][0] as number;
    expect(delayMs).toBeGreaterThan(590_000);
    expect(delayMs).toBeLessThanOrEqual(600_000);
  });

  it('does not delay the queue when nothing was rate limited', async () => {
    mockFindMany.mockResolvedValue([{ handle: 'a' }]);
    mockFetchXMetrics.mockResolvedValue(undefined);
    const delayQueue = vi.fn();

    await expect(runXMetricsRefreshJob(delayQueue)).resolves.toBeUndefined();

    expect(delayQueue).not.toHaveBeenCalled();
  });
});
