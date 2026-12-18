import type { Request, Response, NextFunction } from 'express';
import { BadRequestError } from '../../common/errors/AppError.js';
import { sendEmailSchema } from './email.schema.js';
import { sendEmailNotification, unsubscribeFromWeeklyDigest } from './email.service.js';

export async function send(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = sendEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Invalid email notification payload', parsed.error.issues);
    }

    const result = await sendEmailNotification({
      userId: req.auth!.userId,
      ...parsed.data,
    });

    res.status(202).json({ data: result });
  } catch (error) {
    next(error);
  }
}

/** GET/POST /email/unsubscribe?token= — public, the signed token is the credential (issue #1909). */
export async function unsubscribe(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : undefined;
    if (!token) {
      throw new BadRequestError('An unsubscribe token is required');
    }
    await unsubscribeFromWeeklyDigest(token);
    res.status(200).json({ data: { unsubscribed: true, list: 'weekly_earnings_digest' } });
  } catch (error) {
    next(error);
  }
}
