/** Issue #1901 — streaming payout CSV export. */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../db/prisma.js', () => ({ prisma: {} }));

import { errorHandler } from '../../common/middleware/errorHandler.js';
import { csvCell, stroopsToXlm } from './payouts.csv.js';
import {
  PAYOUT_EXPORT_PAGE_SIZE,
  createPayoutExportController,
  type PayoutPageFetcher,
} from './payouts.export.js';

function appWith(fetchPage: PayoutPageFetcher, authed = true) {
  return express()
    .use((req, _res, next) => {
      if (authed) (req as express.Request).user = { id: 'user_1', stellarAddress: 'G', username: null };
      next();
    })
    .get('/export.csv', createPayoutExportController(fetchPage))
    .use(errorHandler);
}

const row = (i: number) => ({
  id: `wd_${i}`,
  requestedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
  confirmedAt: i % 2 ? null : new Date(Date.UTC(2026, 0, 2)),
  status: 'CONFIRMED',
  amount: 123_456_789n,
  fee: 2_469_135n,
  txHash: 'abc',
});

describe('payout CSV helpers', () => {
  it('formats stroops as XLM with exactly 7 decimals', () => {
    expect(stroopsToXlm(123_456_789n)).toBe('12.3456789');
    expect(stroopsToXlm(1n)).toBe('0.0000001');
    expect(stroopsToXlm(0n)).toBe('0.0000000');
    expect(stroopsToXlm(-10_000_000n)).toBe('-1.0000000');
  });

  it('quotes per RFC 4180 and neutralises formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(null)).toBe('');
  });
});

describe('GET /payouts/export.csv', () => {
  it('streams every page with ISO dates and XLM amounts', async () => {
    const rows = Array.from({ length: PAYOUT_EXPORT_PAGE_SIZE + 2 }, (_, i) => row(i));
    const fetchPage = vi.fn<PayoutPageFetcher>(async ({ cursor, take }) => {
      const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
      return rows.slice(start, start + take);
    });

    const res = await request(appWith(fetchPage)).get('/export.csv?from=2026-01-01&to=2026-02-01');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toContain('payouts.csv');
    const lines = res.text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    expect(lines[0]).toBe('id,requested_at,confirmed_at,status,gross_xlm,fee_xlm,net_xlm,tx_hash');
    expect(lines).toHaveLength(rows.length + 1);
    expect(lines[1]).toBe(
      'wd_0,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,CONFIRMED,12.3456789,0.2469135,12.0987654,abc',
    );
    expect(lines[2].split(',')[2]).toBe('');

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[0][0]).toMatchObject({
      userId: 'user_1',
      from: new Date('2026-01-01'),
      to: new Date('2026-02-01'),
      take: PAYOUT_EXPORT_PAGE_SIZE,
    });
    expect(fetchPage.mock.calls[1][0].cursor).toBe(`wd_${PAYOUT_EXPORT_PAGE_SIZE - 1}`);
  });

  it('returns just the header for an empty range', async () => {
    const res = await request(appWith(vi.fn<PayoutPageFetcher>(async () => []))).get('/export.csv');
    expect(res.status).toBe(200);
    expect(res.text.replace(/^\uFEFF/, '')).toBe('id,requested_at,confirmed_at,status,gross_xlm,fee_xlm,net_xlm,tx_hash\r\n');
  });

  it('rejects an inverted range and unauthenticated calls', async () => {
    expect((await request(appWith(vi.fn())).get('/export.csv?from=2026-02-01&to=2026-01-01')).status).toBe(400);
    expect((await request(appWith(vi.fn(), false)).get('/export.csv')).status).toBe(401);
  });
});
