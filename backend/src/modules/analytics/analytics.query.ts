/**
 * #1910 — Time-bucketed earnings with timezone support
 *
 * Earnings charts previously bucketed by UTC, so a creator in UTC-8 saw evening
 * tips land on the following day. This query buckets tips in the creator's own
 * IANA timezone using `date_trunc(... AT TIME ZONE tz)`.
 *
 * `Tip.createdAt` is stored as a `timestamp` (without time zone) holding UTC, so
 * it is first tagged as UTC and then converted to the requested local zone:
 *
 *   date_trunc(bucket, ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE tz)
 *
 * The timezone is validated against an explicit allowlist before it reaches SQL,
 * and is still passed as a bound parameter (never interpolated).
 */

import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma as defaultPrisma } from '../../db/prisma.js';

/**
 * IANA timezones accepted by the earnings endpoint. Kept explicit so that only
 * zones known to both the JS runtime and PostgreSQL's tz database are accepted.
 */
export const SUPPORTED_TIMEZONES = [
  'UTC',
  // Americas
  'America/Anchorage',
  'America/Argentina/Buenos_Aires',
  'America/Bogota',
  'America/Chicago',
  'America/Denver',
  'America/Halifax',
  'America/Los_Angeles',
  'America/Mexico_City',
  'America/New_York',
  'America/Phoenix',
  'America/Santiago',
  'America/Sao_Paulo',
  'America/St_Johns',
  'America/Toronto',
  'America/Vancouver',
  'Pacific/Honolulu',
  // Europe
  'Europe/Amsterdam',
  'Europe/Athens',
  'Europe/Berlin',
  'Europe/Dublin',
  'Europe/Istanbul',
  'Europe/Kyiv',
  'Europe/Lisbon',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Moscow',
  'Europe/Paris',
  'Europe/Rome',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Europe/Zurich',
  // Africa
  'Africa/Accra',
  'Africa/Cairo',
  'Africa/Casablanca',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Nairobi',
  // Asia
  'Asia/Bangkok',
  'Asia/Dhaka',
  'Asia/Dubai',
  'Asia/Hong_Kong',
  'Asia/Jakarta',
  'Asia/Jerusalem',
  'Asia/Karachi',
  'Asia/Kathmandu',
  'Asia/Kolkata',
  'Asia/Manila',
  'Asia/Riyadh',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tehran',
  'Asia/Tokyo',
  // Oceania
  'Australia/Adelaide',
  'Australia/Brisbane',
  'Australia/Perth',
  'Australia/Sydney',
  'Pacific/Auckland',
] as const;

export type SupportedTimezone = (typeof SUPPORTED_TIMEZONES)[number];

const TIMEZONE_SET: ReadonlySet<string> = new Set(SUPPORTED_TIMEZONES);

export function isSupportedTimezone(tz: string): tz is SupportedTimezone {
  return TIMEZONE_SET.has(tz);
}

export const EARNINGS_BUCKETS = ['hour', 'day', 'week', 'month'] as const;
export type EarningsBucket = (typeof EARNINGS_BUCKETS)[number];

/** Upper bound on the number of buckets a single request may span. */
export const MAX_BUCKETS: Record<EarningsBucket, number> = {
  hour: 24 * 31,
  day: 366 * 2,
  week: 52 * 5,
  month: 12 * 10,
};

const BUCKET_MS: Record<EarningsBucket, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 31 * 24 * 60 * 60 * 1000,
};

const DEFAULT_RANGE_DAYS = 30;

export const earningsQuerySchema = z
  .object({
    address: z.string().trim().min(1, 'address is required'),
    tz: z
      .string()
      .trim()
      .default('UTC')
      .refine(isSupportedTimezone, { message: 'Unsupported timezone' }),
    bucket: z.enum(EARNINGS_BUCKETS).default('day'),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .transform((q, ctx) => {
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - DEFAULT_RANGE_DAYS * BUCKET_MS.day);

    if (from.getTime() >= to.getTime()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['from'], message: '`from` must be before `to`' });
      return z.NEVER;
    }

    const span = Math.ceil((to.getTime() - from.getTime()) / BUCKET_MS[q.bucket]);
    if (span > MAX_BUCKETS[q.bucket]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: `Range too large for bucket "${q.bucket}" (max ${MAX_BUCKETS[q.bucket]} buckets)`,
      });
      return z.NEVER;
    }

    return {
      address: q.address,
      tz: q.tz as SupportedTimezone,
      bucket: q.bucket,
      from,
      to,
    };
  });

export type EarningsQuery = z.output<typeof earningsQuerySchema>;

export interface EarningsBucketRow {
  /** Bucket start as local wall-clock time in `tz`, e.g. `2026-03-08T00:00:00`. */
  bucket: string;
  /** Bucket start as an absolute UTC instant. */
  bucketStartUtc: string;
  /** Sum of confirmed tip amounts in the bucket, in stroops (string to keep bigint precision). */
  totalStroops: string;
  tipCount: number;
}

export interface EarningsSeries {
  address: string;
  tz: SupportedTimezone;
  bucket: EarningsBucket;
  from: string;
  to: string;
  buckets: EarningsBucketRow[];
}

interface RawRow {
  bucket_local: string;
  bucket_start_utc: Date;
  total_stroops: string | null;
  tip_count: number;
}

type RawQueryClient = Pick<typeof defaultPrisma, '$queryRaw'>;

/** Builds the bucketing SQL. Exported for tests. */
export function buildEarningsSql(q: EarningsQuery): Prisma.Sql {
  const localBucket = Prisma.sql`date_trunc(${q.bucket}, ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${q.tz})`;

  return Prisma.sql`
    SELECT
      to_char(${localBucket}, 'YYYY-MM-DD"T"HH24:MI:SS') AS bucket_local,
      (${localBucket}) AT TIME ZONE ${q.tz}              AS bucket_start_utc,
      SUM("amountStroops")::text                          AS total_stroops,
      COUNT(*)::int                                       AS tip_count
    FROM "Tip"
    WHERE "toAddress" = ${q.address}
      AND "status" = 'CONFIRMED'
      AND "createdAt" >= ${q.from}
      AND "createdAt" <  ${q.to}
    GROUP BY 1, 2
    ORDER BY 2 ASC
  `;
}

/**
 * Returns confirmed earnings for a creator bucketed by hour/day/week/month in
 * the creator's timezone. Only non-empty buckets are returned.
 */
export async function getEarningsSeries(
  q: EarningsQuery,
  client: RawQueryClient = defaultPrisma,
): Promise<EarningsSeries> {
  if (!isSupportedTimezone(q.tz)) {
    // Defence in depth: never let an unvalidated zone reach the database.
    throw new Error(`Unsupported timezone: ${q.tz}`);
  }

  const rows = await client.$queryRaw<RawRow[]>(buildEarningsSql(q));

  return {
    address: q.address,
    tz: q.tz,
    bucket: q.bucket,
    from: q.from.toISOString(),
    to: q.to.toISOString(),
    buckets: rows.map((r) => ({
      bucket: r.bucket_local,
      bucketStartUtc: new Date(r.bucket_start_utc).toISOString(),
      totalStroops: r.total_stroops ?? '0',
      tipCount: Number(r.tip_count),
    })),
  };
}
