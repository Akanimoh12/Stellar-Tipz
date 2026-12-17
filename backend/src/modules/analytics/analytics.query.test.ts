/**
 * Unit tests for #1910 — time-bucketed earnings with timezone support.
 * The raw query client is injected, so no database is needed.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../db/prisma.js', () => ({ prisma: { $queryRaw: vi.fn() } }));

import {
  SUPPORTED_TIMEZONES,
  buildEarningsSql,
  earningsQuerySchema,
  getEarningsSeries,
  isSupportedTimezone,
  type EarningsQuery,
} from './analytics.query.js';

const ADDRESS = 'GCREATOR';

describe('timezone validation', () => {
  it('accepts every zone in the allowlist', () => {
    for (const tz of SUPPORTED_TIMEZONES) {
      expect(isSupportedTimezone(tz)).toBe(true);
    }
  });

  it('every allowlisted zone is a real IANA zone', () => {
    for (const tz of SUPPORTED_TIMEZONES) {
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: tz })).not.toThrow();
    }
  });

  it('rejects unknown zones and SQL-looking input', () => {
    for (const tz of ['Mars/Olympus', 'utc', "UTC'; DROP TABLE \"Tip\";--", '+08:00', '']) {
      const r = earningsQuerySchema.safeParse({ address: ADDRESS, tz });
      expect(r.success).toBe(false);
    }
  });
});

describe('earningsQuerySchema', () => {
  it('applies defaults', () => {
    const q = earningsQuerySchema.parse({ address: ADDRESS });
    expect(q.tz).toBe('UTC');
    expect(q.bucket).toBe('day');
    expect(q.to.getTime() - q.from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('requires address', () => {
    expect(earningsQuerySchema.safeParse({}).success).toBe(false);
  });

  it('rejects an unknown bucket', () => {
    expect(earningsQuerySchema.safeParse({ address: ADDRESS, bucket: 'minute' }).success).toBe(false);
  });

  it('rejects from >= to', () => {
    const r = earningsQuerySchema.safeParse({
      address: ADDRESS,
      from: '2026-03-02T00:00:00Z',
      to: '2026-03-01T00:00:00Z',
    });
    expect(r.success).toBe(false);
  });

  it('rejects ranges with too many buckets', () => {
    const r = earningsQuerySchema.safeParse({
      address: ADDRESS,
      bucket: 'hour',
      from: '2026-01-01T00:00:00Z',
      to: '2026-06-01T00:00:00Z',
    });
    expect(r.success).toBe(false);
  });
});

describe('buildEarningsSql', () => {
  const q: EarningsQuery = {
    address: ADDRESS,
    tz: 'America/Los_Angeles',
    bucket: 'day',
    from: new Date('2026-03-01T00:00:00Z'),
    to: new Date('2026-03-10T00:00:00Z'),
  };

  it('buckets with date_trunc AT TIME ZONE', () => {
    const sql = buildEarningsSql(q);
    expect(sql.sql).toMatch(/date_trunc\(\$\d+, \("createdAt" AT TIME ZONE 'UTC'\) AT TIME ZONE \$\d+\)/);
  });

  it('binds tz, bucket and address as parameters instead of interpolating', () => {
    const sql = buildEarningsSql(q);
    expect(sql.sql).not.toContain('America/Los_Angeles');
    expect(sql.sql).not.toContain(ADDRESS);
    expect(sql.values).toEqual(
      expect.arrayContaining(['America/Los_Angeles', 'day', ADDRESS, q.from, q.to]),
    );
  });

  it('only counts confirmed tips', () => {
    expect(buildEarningsSql(q).sql).toContain(`"status" = 'CONFIRMED'`);
  });
});

describe('getEarningsSeries', () => {
  it('maps raw rows into the response shape', async () => {
    const client = {
      $queryRaw: vi.fn().mockResolvedValue([
        {
          // A tip at 2026-03-08T03:30Z is the evening of 03-07 in Los Angeles.
          bucket_local: '2026-03-07T00:00:00',
          bucket_start_utc: new Date('2026-03-07T08:00:00Z'),
          total_stroops: '90071992547409930',
          tip_count: 2,
        },
        {
          bucket_local: '2026-03-08T00:00:00',
          bucket_start_utc: new Date('2026-03-08T08:00:00Z'),
          total_stroops: null,
          tip_count: 0,
        },
      ]),
    };

    const q = earningsQuerySchema.parse({
      address: ADDRESS,
      tz: 'America/Los_Angeles',
      from: '2026-03-01T00:00:00Z',
      to: '2026-03-10T00:00:00Z',
    });
    const result = await getEarningsSeries(q, client as never);

    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      address: ADDRESS,
      tz: 'America/Los_Angeles',
      bucket: 'day',
      from: '2026-03-01T00:00:00.000Z',
      to: '2026-03-10T00:00:00.000Z',
      buckets: [
        {
          bucket: '2026-03-07T00:00:00',
          bucketStartUtc: '2026-03-07T08:00:00.000Z',
          totalStroops: '90071992547409930',
          tipCount: 2,
        },
        {
          bucket: '2026-03-08T00:00:00',
          bucketStartUtc: '2026-03-08T08:00:00.000Z',
          totalStroops: '0',
          tipCount: 0,
        },
      ],
    });
  });

  it('refuses an unvalidated timezone without querying', async () => {
    const client = { $queryRaw: vi.fn() };
    const q = {
      address: ADDRESS,
      tz: 'Not/AZone',
      bucket: 'day',
      from: new Date('2026-03-01T00:00:00Z'),
      to: new Date('2026-03-02T00:00:00Z'),
    } as unknown as EarningsQuery;

    await expect(getEarningsSeries(q, client as never)).rejects.toThrow(/Unsupported timezone/);
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });
});
