import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: { jobs: { scheduleJitterMs: 60_000, scheduleOffsetsMs: {} as Record<string, number> } },
}));

vi.mock('../config/index.js', () => ({ config: mockConfig }));
vi.mock('../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { hashedJitterMs, resolveOffsetMs, scheduleRepeatable } from './scheduler.js';

describe('scheduleRepeatable', () => {
  const mockAdd = vi.fn();
  const mockGetRepeatableJobs = vi.fn();
  const mockRemove = vi.fn();

  const queue = {
    name: 'test-queue',
    add: mockAdd,
    getRepeatableJobs: mockGetRepeatableJobs,
    removeRepeatableByKey: mockRemove,
  } as any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.jobs.scheduleJitterMs = 60_000;
    mockConfig.jobs.scheduleOffsetsMs = {};
  });

  it('adds a repeatable job with an offset-bearing id when not already scheduled', async () => {
    mockGetRepeatableJobs.mockResolvedValue([]);
    const offset = hashedJitterMs('test-queue', 'my-job', 60_000);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockAdd).toHaveBeenCalledWith(
      'my-job',
      {},
      { repeat: { pattern: '*/5 * * * *', offset }, jobId: `schedule-my-job-o${offset}` },
    );
  });

  it('keeps the legacy job id when jitter is disabled', async () => {
    mockConfig.jobs.scheduleJitterMs = 0;
    mockGetRepeatableJobs.mockResolvedValue([]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockAdd).toHaveBeenCalledWith(
      'my-job',
      {},
      { repeat: { pattern: '*/5 * * * *', offset: 0 }, jobId: 'schedule-my-job' },
    );
  });

  it('skips if same name, pattern and offset already exist', async () => {
    const offset = hashedJitterMs('test-queue', 'my-job', 60_000);
    mockGetRepeatableJobs.mockResolvedValue([
      { key: 'k', name: 'my-job', pattern: '*/5 * * * *', id: `schedule-my-job-o${offset}` },
    ]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('replaces a legacy un-jittered registration of the same schedule', async () => {
    mockGetRepeatableJobs.mockResolvedValue([
      { key: 'legacy-key', name: 'my-job', pattern: '*/5 * * * *', id: 'schedule-my-job' },
    ]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockRemove).toHaveBeenCalledWith('legacy-key');
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it('adds if same name exists with a different pattern', async () => {
    mockGetRepeatableJobs.mockResolvedValue([{ key: 'k', name: 'my-job', pattern: '0 * * * *' }]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('adds if same pattern exists with a different name', async () => {
    mockGetRepeatableJobs.mockResolvedValue([{ key: 'k', name: 'other-job', pattern: '*/5 * * * *' }]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '*/5 * * * *' });

    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it('honours an explicit offsetMs', async () => {
    mockGetRepeatableJobs.mockResolvedValue([]);

    await scheduleRepeatable({ queue, name: 'my-job', pattern: '0 * * * *', offsetMs: 15_000 });

    expect(mockAdd).toHaveBeenCalledWith(
      'my-job',
      {},
      { repeat: { pattern: '0 * * * *', offset: 15_000 }, jobId: 'schedule-my-job-o15000' },
    );
  });
});

describe('start offsets', () => {
  beforeEach(() => {
    mockConfig.jobs.scheduleJitterMs = 60_000;
    mockConfig.jobs.scheduleOffsetsMs = {};
  });

  it('is deterministic and bounded by the jitter window', () => {
    const a = hashedJitterMs('q', 'job', 60_000);
    expect(a).toBe(hashedJitterMs('q', 'job', 60_000));
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(60_000);
  });

  it('spreads different jobs across the window', () => {
    const names = Array.from({ length: 20 }, (_, i) => `job-${i}`);
    const offsets = new Set(names.map((n) => hashedJitterMs('q', n, 60_000)));
    expect(offsets.size).toBeGreaterThan(15);
  });

  it('returns 0 when jitter is disabled', () => {
    expect(hashedJitterMs('q', 'job', 0)).toBe(0);
  });

  it('prefers explicit option, then per-job config, then hashed jitter', () => {
    mockConfig.jobs.scheduleOffsetsMs = { 'q:job': 12_000 };
    expect(resolveOffsetMs('q', 'job', 5_000)).toBe(5_000);
    expect(resolveOffsetMs('q', 'job')).toBe(12_000);
    expect(resolveOffsetMs('q', 'other')).toBe(hashedJitterMs('q', 'other', 60_000));
  });
});
