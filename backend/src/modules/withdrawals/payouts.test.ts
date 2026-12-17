/** Tests for #1901 — streaming payout CSV export. */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../db/prisma.js', () => ({ prisma: {} }));

import { EXPORT_PAGE_SIZE, makeExportController, type PageFetcher } from './payouts.controller.js';
import { csvCell, stroopsToXlm } from './payouts.csv.js';
import { errorHandler } from '../../common/middleware/errorHandler.js';

function appWith(fetchPage: PageFetcher, authed = true) {
  return express()
    .use((req, _res, next) => {
      if (authed) (req as express.Request).auth = { userId: 'u1', stellarAddress: 'G', role: 'user', scopes: [] };
      next();
    })
    .get('/export.csv', makeExportController(fetchPage))
    .use(errorHandler);
}

const row = (i: number) => ({
  id: `w${i}`,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
  updatedAt: new Date(Date.UTC(2026, 0, 2)),
  status: 'COMPLETED',
  amountStroops: 12_345_678n,
  destination: 'GDEST',
  txHash: null,
});

describe('csv helpers', () => {
  it('formats XLM with 7 decimals', () => {
    expect(stroopsToXlm(12_345_678n)).toBe('1.2345678');
    expect(stroopsToXlm(1n)).toBe('0.0000001');
    expect(stroopsToXlm(0n)).toBe('0.0000000');
  });
  it('quotes and neutralises formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
  });
});

describe('GET /payouts/export.csv', () => {
  it('streams all pages with ISO dates and XLM amounts', async () => {
    const total = EXPORT_PAGE_SIZE + 3;
    const rows = Array.from({ length: total }, (_, i) => row(i));
    const fetchPage = vi.fn<PageFetcher>(async ({ cursor, take }) => {
      const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
      return rows.slice(start, start + take);
    });
    const res = await request(appWith(fetchPage)).get('/export.csv?from=2026-01-01&to=2026-02-01');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('id,created_at,updated_at,status,amount_xlm,destination,tx_hash');
    expect(lines).toHaveLength(total + 1);
    expect(lines[1]).toBe('w0,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,COMPLETED,1.2345678,GDEST,');
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[0][0]).toMatchObject({ userId: 'u1', take: EXPORT_PAGE_SIZE });
    expect(fetchPage.mock.calls[1][0].cursor).toBe(`w${EXPORT_PAGE_SIZE - 1}`);
  });

  it('rejects from >= to', async () => {
    const res = await request(appWith(vi.fn())).get('/export.csv?from=2026-02-01&to=2026-01-01');
    expect(res.status).toBe(400);
  });

  it('requires auth', async () => {
    const res = await request(appWith(vi.fn(), false)).get('/export.csv');
    expect(res.status).toBe(401);
  });
});
