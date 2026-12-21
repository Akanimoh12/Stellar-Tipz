import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { BadRequestError, UnauthorizedError } from '../../common/errors/AppError.js';
import { PAYOUT_CSV_HEADER, csvLine, payoutCsvLine, type PayoutCsvRow } from './payouts.csv.js';

/** Rows fetched per DB round-trip; memory use is bounded by this, not by the date range. */
export const PAYOUT_EXPORT_PAGE_SIZE = 500;

export const payoutExportQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from < q.to, {
    message: '`from` must be before `to`',
    path: ['from'],
  });

export type PayoutPageFetcher = (args: {
  userId: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  take: number;
}) => Promise<PayoutCsvRow[]>;

/** Keyset-paginated read of a creator's withdrawals in [from, to), oldest first. */
export const fetchPayoutPage: PayoutPageFetcher = ({ userId, from, to, cursor, take }) =>
  prisma.withdrawal.findMany({
    where: { userId, requestedAt: { gte: from, lt: to } },
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    take,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      requestedAt: true,
      confirmedAt: true,
      status: true,
      amount: true,
      fee: true,
      txHash: true,
    },
  });

/** Writes a chunk and waits for `drain` when the socket buffer is full. */
function writeChunk(res: Response, chunk: string): Promise<void> {
  if (res.write(chunk)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onDrain = () => {
      res.off('close', onClose);
      resolve();
    };
    const onClose = () => {
      res.off('drain', onDrain);
      reject(new Error('Client closed connection'));
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

/**
 * GET /payouts/export.csv?from=&to= — issue #1901.
 * Streams the authenticated creator's payouts as CSV, one page at a time.
 */
export function createPayoutExportController(fetchPage: PayoutPageFetcher = fetchPayoutPage) {
  return async function exportPayoutsCsv(req: Request, res: Response, next: NextFunction) {
    let streaming = false;
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const parsed = payoutExportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new BadRequestError('Invalid query parameters', parsed.error.issues);
      const { from, to } = parsed.data;

      res.status(200);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="payouts.csv"');
      res.setHeader('Cache-Control', 'no-store');
      streaming = true;
      // The BOM makes Excel read the file as UTF-8.
      await writeChunk(res, `\uFEFF${csvLine(PAYOUT_CSV_HEADER)}`);

      let cursor: string | undefined;
      for (;;) {
        const page = await fetchPage({ userId, from, to, cursor, take: PAYOUT_EXPORT_PAGE_SIZE });
        if (page.length === 0) break;
        await writeChunk(res, page.map(payoutCsvLine).join(''));
        if (page.length < PAYOUT_EXPORT_PAGE_SIZE) break;
        cursor = page[page.length - 1].id;
      }
      res.end();
    } catch (err) {
      // Headers are already sent once streaming starts; abort the response instead.
      if (streaming) res.destroy(err instanceof Error ? err : undefined);
      else next(err);
    }
  };
}
