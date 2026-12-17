import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { BadRequestError } from '../../common/errors/AppError.js';
import { earningsQuerySchema, getEarningsSeries } from './analytics.query.js';

/**
 * GET /analytics/earnings
 * Confirmed earnings for a creator, bucketed in the creator's timezone.
 *
 * Query params:
 *   address: creator Stellar address (required)
 *   tz:      IANA timezone from the supported list (default: "UTC")
 *   bucket:  "hour" | "day" | "week" | "month" (default: "day")
 *   from:    ISO date, inclusive (default: 30 days before `to`)
 *   to:      ISO date, exclusive (default: now)
 *
 * Issue #1910
 */
export async function getEarningsController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = earningsQuerySchema.parse(req.query);
    const series = await getEarningsSeries(query);
    res.json({ data: series });
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(new BadRequestError('Invalid query parameters', error.issues));
    } else {
      next(error);
    }
  }
}
