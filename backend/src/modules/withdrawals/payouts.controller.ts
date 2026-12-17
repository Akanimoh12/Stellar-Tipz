import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { BadRequestError, UnauthorizedError } from '../../common/errors/AppError.js';
import { CSV_HEADER, payoutToCsvLine, toCsvLine, type PayoutRow } from './payouts.csv.js';

export const EXPORT_PAGE_SIZE = 500;

export const exportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from < q.to, { message: '`from` must be before `to`' });

export type PageFetcher = (args: {
  userId: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  take: number;
}) => Promise<PayoutRow[]>;

export const fetchPayoutPage: PageFetcher = ({ userId, from, to, cursor, take }) =>
  prisma.withdrawal.findMany({
    where: { userId, createdAt: { gte: from, lt: to } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      createdAt: true,
      updatedAt: true,
      status: true,
      amountStroops: true,
      destination: true,
      txHash: true,
    },
  });

/** Write and wait for drain when the socket buffer is full (backpressure). */
function write(res: Response, chunk: string): Promise<void> {
  if (res.write(chunk)) return Promise.resolve();
  return new Promise((resolve) => res.once('drain', resolve));
}

/**
 * GET /payouts/export.csv?from=&to= — issue #1901
 * Streams the caller's payouts page by page (keyset pagination), so memory
 * stays flat regardless of range size.
 */
export function makeExportController(fetchPage: PageFetcher = fetchPayoutPage) {
  return async function exportPayoutsCsv(req: Request, res: Response, next: NextFunction) {
    let started = false;
    try {
      if (!req.auth) throw new UnauthorizedError();
      const parsed = exportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Invalid query parameters', parsed.error.issues);
      const { from, to } = parsed.data;

      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="payouts.csv"');
      started = true;
      // UTF-8 BOM so Excel detects the encoding.
      await write(res, '\uFEFF' + toCsvLine(CSV_HEADER));

      let cursor: string | undefined;
      for (;;) {
        const page = await fetchPage({ userId: req.auth.userId, from, to, cursor, take: EXPORT_PAGE_SIZE });
        if (page.length === 0) break;
        await write(res, page.map(payoutToCsvLine).join(''));
        if (page.length < EXPORT_PAGE_SIZE) break;
        cursor = page[page.length - 1].id;
      }
      res.end();
    } catch (err) {
      if (started) res.destroy(err as Error);
      else next(err);
    }
  };
}
