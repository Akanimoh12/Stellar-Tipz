import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../common/errors/AppError.js';
import { replayDelivery, sendTestPing } from './webhooks.service.js';

function userId(req: Request): string {
  if (!req.auth) throw new UnauthorizedError();
  return req.auth.userId;
}

/** POST /webhooks/:id/test — issue #1907 */
export async function testWebhookController(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ data: await sendTestPing(userId(req), req.params.id) });
  } catch (err) {
    next(err);
  }
}

/** POST /webhooks/deliveries/:id/replay — issue #1906 */
export async function replayDeliveryController(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(201).json({ data: await replayDelivery(userId(req), req.params.id) });
  } catch (err) {
    next(err);
  }
}
