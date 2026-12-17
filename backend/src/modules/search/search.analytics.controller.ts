import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { getTopZeroResults } from './zero-result.store.js';

const zeroResultsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(30).default(7),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

/** GET /search/admin/zero-results — top queries that returned nothing. */
export async function getZeroResultQueries(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { days, limit } = zeroResultsQuerySchema.parse(req.query);
    const data = await getTopZeroResults(days, limit);
    res.status(200).json({ data, days, limit });
  } catch (err) {
    next(err);
  }
}
