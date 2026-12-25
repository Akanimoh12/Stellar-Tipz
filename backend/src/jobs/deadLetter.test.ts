import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  recordDeadLetter,
  attachDeadLetterHandler,
  listDeadLetterJobs,
  requeueDeadLetterJob,
  requeueDeadLetterJobs,
  purgeDeadLetterJobs,
  MAX_REQUEUE_PER_CALL,
} from './deadLetter.js';
import { BadRequestError, NotFoundError } from '../common/errors/AppError.js';

const {
  mockCreate,
  mockFindMany,
  mockFindUnique,
  mockDeleteMany,
  mockCount,
  mockGetQueue,
  mockAdd,
  mockAddBulk,
} = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockFindMany: vi.fn(),
  mockFindUnique: vi.fn(),
  mockDeleteMany: vi.fn(),
  mockCount: vi.fn(),
  mockGetQueue: vi.fn(),
  mockAdd: vi.fn(),
  mockAddBulk: vi.fn(),
}));

vi.mock('../db/prisma.js', () => ({
  prisma: {
    deadLetterJob: {
      create: mockCreate,
      findMany: mockFindMany,
      findUnique: mockFindUnique,
      deleteMany: mockDeleteMany,
      count: mockCount,
    },
  },
}));

vi.mock('./queueFactory.js', () => ({ getQueue: mockGetQueue }));

vi.mock('../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

describe('recordDeadLetter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists the job under the given queue', async () => {
    const job = { id: 'job-1', name: 'refresh', data: { handle: 'a' }, attemptsMade: 5 } as any;

    await recordDeadLetter('x-metrics-refresh', job, new Error('boom'));

    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        queue: 'x-metrics-refresh',
        jobId: 'job-1',
        jobName: 'refresh',
        data: { handle: 'a' },
        failedReason: 'boom',
        attemptsMade: 5,
      },
    });
  });
});

describe('attachDeadLetterHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockResolvedValue({});
  });

  it('records the job once attempts are exhausted', async () => {
    let failedHandler: ((job: any, err: Error) => void) | undefined;
    const worker = {
      on: vi.fn((event: string, handler: any) => {
        if (event === 'failed') failedHandler = handler;
      }),
    } as any;

    attachDeadLetterHandler(worker, 'x-metrics-refresh');

    const job = { id: 'job-1', name: 'refresh', data: {}, attemptsMade: 3, opts: { attempts: 3 } };
    failedHandler?.(job, new Error('boom'));
    await Promise.resolve();
    await Promise.resolve();

    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('does not record the job while retries remain', async () => {
    let failedHandler: ((job: any, err: Error) => void) | undefined;
    const worker = {
      on: vi.fn((event: string, handler: any) => {
        if (event === 'failed') failedHandler = handler;
      }),
    } as any;

    attachDeadLetterHandler(worker, 'x-metrics-refresh');

    const job = { id: 'job-1', name: 'refresh', data: {}, attemptsMade: 1, opts: { attempts: 3 } };
    failedHandler?.(job, new Error('boom'));
    await Promise.resolve();

    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('ignores failures with no job instance', () => {
    let failedHandler: ((job: any, err: Error) => void) | undefined;
    const worker = {
      on: vi.fn((event: string, handler: any) => {
        if (event === 'failed') failedHandler = handler;
      }),
    } as any;

    attachDeadLetterHandler(worker, 'x-metrics-refresh');

    expect(() => failedHandler?.(undefined, new Error('boom'))).not.toThrow();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('can omit domain-handled UnrecoverableError failures', async () => {
    type FailedHandler = (
      job: { id: string; attemptsMade: number; opts: { attempts: number } },
      err: Error,
    ) => void;
    let failedHandler: FailedHandler | undefined;
    const worker = {
      on: vi.fn((event: string, handler: FailedHandler) => {
        if (event === 'failed') failedHandler = handler;
      }),
    } as unknown as Parameters<typeof attachDeadLetterHandler>[0];

    attachDeadLetterHandler(worker, 'webhook-delivery', { skipUnrecoverable: true });

    const error = new Error('HTTP 400');
    error.name = 'UnrecoverableError';
    failedHandler?.(
      { id: 'job-1', attemptsMade: 5, opts: { attempts: 5 } },
      error,
    );
    await Promise.resolve();

    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('listDeadLetterJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists jobs ordered by most recent failure, optionally filtered by queue', async () => {
    mockFindMany.mockResolvedValue([]);

    await listDeadLetterJobs({ queue: 'x-metrics-refresh', limit: 10 });

    expect(mockFindMany).toHaveBeenCalledWith({
      where: { queue: 'x-metrics-refresh' },
      orderBy: { failedAt: 'desc' },
      take: 10,
    });
  });

  it('defaults to no queue filter and a limit of 50', async () => {
    mockFindMany.mockResolvedValue([]);

    await listDeadLetterJobs();

    expect(mockFindMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { failedAt: 'desc' },
      take: 50,
    });
  });
});

describe('listDeadLetterJobs filters (issue #1928)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindMany.mockResolvedValue([]);
  });

  it('filters by queue, job name and failure window, and pages with offset', async () => {
    const from = new Date('2026-01-01T00:00:00Z');
    const to = new Date('2026-01-31T00:00:00Z');

    await listDeadLetterJobs({ queue: 'payout', jobName: 'sweep', from, to, limit: 20, offset: 40 });

    expect(mockFindMany).toHaveBeenCalledWith({
      where: { queue: 'payout', jobName: 'sweep', failedAt: { gte: from, lte: to } },
      orderBy: { failedAt: 'desc' },
      take: 20,
      skip: 40,
    });
  });

  it('supports an open-ended failure window', async () => {
    const from = new Date('2026-01-01T00:00:00Z');

    await listDeadLetterJobs({ from });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { failedAt: { gte: from } } }),
    );
  });
});

describe('requeueDeadLetterJob (issue #1928)', () => {
  const row = {
    id: 'dlq-1',
    queue: 'x-metrics-refresh',
    jobId: 'job-7',
    jobName: 'refresh',
    data: { handle: 'alice' },
    failedReason: 'boom',
    attemptsMade: 3,
    failedAt: new Date('2026-01-01T00:00:00Z'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetQueue.mockReturnValue({ add: mockAdd, addBulk: mockAddBulk });
    mockAdd.mockImplementation(async (_name: string, _data: unknown, opts: { jobId: string }) => ({ id: opts.jobId }));
    mockDeleteMany.mockResolvedValue({ count: 1 });
  });

  it('re-adds the job to its queue with its original name and data, then removes the row', async () => {
    mockFindUnique.mockResolvedValue(row);

    const result = await requeueDeadLetterJob('dlq-1');

    expect(mockGetQueue).toHaveBeenCalledWith('x-metrics-refresh');
    expect(mockAdd).toHaveBeenCalledWith('refresh', { handle: 'alice' }, { jobId: 'dlq-requeue-dlq-1' });
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { id: 'dlq-1' } });
    expect(result).toEqual({
      id: 'dlq-1',
      queue: 'x-metrics-refresh',
      jobName: 'refresh',
      jobId: 'dlq-requeue-dlq-1',
    });
  });

  it('uses a BullMQ-safe deterministic job id so a double requeue dedupes', async () => {
    mockFindUnique.mockResolvedValue(row);

    await requeueDeadLetterJob('dlq-1');

    const [, , opts] = mockAdd.mock.calls[0] as [string, unknown, { jobId: string }];
    expect(opts.jobId).not.toContain(':');
  });

  it('throws NotFoundError for an unknown id', async () => {
    mockFindUnique.mockResolvedValue(null);

    await expect(requeueDeadLetterJob('missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('refuses sanitized webhook deliveries, which cannot be replayed', async () => {
    mockFindUnique.mockResolvedValue({ ...row, queue: 'webhook-delivery' });

    await expect(requeueDeadLetterJob('dlq-1')).rejects.toBeInstanceOf(BadRequestError);
    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockDeleteMany).not.toHaveBeenCalled();
  });

  it('keeps the row when the queue rejects the job', async () => {
    mockFindUnique.mockResolvedValue(row);
    mockAdd.mockRejectedValueOnce(new Error('redis down'));

    await expect(requeueDeadLetterJob('dlq-1')).rejects.toThrow('redis down');
    expect(mockDeleteMany).not.toHaveBeenCalled();
  });
});

describe('requeueDeadLetterJobs (issue #1928)', () => {
  const rowsFor = (ids: string[]) =>
    ids.map((id) => ({ id, queue: 'payout', jobName: 'sweep', data: { id }, failedAt: new Date(0) }));

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetQueue.mockReturnValue({ add: mockAdd, addBulk: mockAddBulk });
    mockAddBulk.mockResolvedValue([]);
    mockDeleteMany.mockResolvedValue({ count: 0 });
    mockCount.mockResolvedValue(0);
  });

  it('requeues every dead job of the queue in batches, oldest first', async () => {
    mockFindMany
      .mockResolvedValueOnce(rowsFor(['a', 'b']))
      .mockResolvedValueOnce(rowsFor(['c']))
      .mockResolvedValueOnce([]);

    const result = await requeueDeadLetterJobs('payout');

    expect(result).toEqual({ queue: 'payout', requeued: 3, remaining: 0 });
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { queue: 'payout', failedAt: { lte: expect.any(Date) } },
        orderBy: { failedAt: 'asc' },
      }),
    );
    expect(mockAddBulk).toHaveBeenNthCalledWith(1, [
      { name: 'sweep', data: { id: 'a' }, opts: { jobId: 'dlq-requeue-a' } },
      { name: 'sweep', data: { id: 'b' }, opts: { jobId: 'dlq-requeue-b' } },
    ]);
    expect(mockDeleteMany).toHaveBeenNthCalledWith(1, { where: { id: { in: ['a', 'b'] } } });
    expect(mockDeleteMany).toHaveBeenNthCalledWith(2, { where: { id: { in: ['c'] } } });
  });

  it('stops at the per-call cap and reports what remains', async () => {
    mockFindMany.mockImplementation(async ({ take }: { take: number }) =>
      rowsFor(Array.from({ length: take }, (_, i) => `r${i}`)),
    );
    mockCount.mockResolvedValue(25);

    const result = await requeueDeadLetterJobs('payout');

    expect(result.requeued).toBe(MAX_REQUEUE_PER_CALL);
    expect(result.remaining).toBe(25);
  });

  it('refuses a non-replayable queue without touching it', async () => {
    await expect(requeueDeadLetterJobs('webhook-delivery')).rejects.toBeInstanceOf(BadRequestError);
    expect(mockGetQueue).not.toHaveBeenCalled();
    expect(mockFindMany).not.toHaveBeenCalled();
  });
});

describe('purgeDeadLetterJobs (issue #1928)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deletes rows that failed more than N days ago', async () => {
    mockDeleteMany.mockResolvedValue({ count: 12 });
    const now = new Date('2026-03-31T00:00:00Z');

    const result = await purgeDeadLetterJobs({ olderThanDays: 30, now });

    const cutoff = new Date('2026-03-01T00:00:00Z');
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { failedAt: { lt: cutoff } } });
    expect(result).toEqual({ purged: 12, cutoff });
  });

  it('can be limited to one queue', async () => {
    mockDeleteMany.mockResolvedValue({ count: 1 });

    await purgeDeadLetterJobs({ olderThanDays: 7, queue: 'payout', now: new Date('2026-03-31T00:00:00Z') });

    expect(mockDeleteMany).toHaveBeenCalledWith({
      where: { failedAt: { lt: new Date('2026-03-24T00:00:00Z') }, queue: 'payout' },
    });
  });
});
