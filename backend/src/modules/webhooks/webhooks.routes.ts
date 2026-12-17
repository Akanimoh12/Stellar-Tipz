import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../auth/auth.middleware.js';
import { replayDeliveryController, testWebhookController } from './webhooks.controller.js';

/** Per-user limit on outbound deliveries triggered by hand. */
function perUser(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.auth?.userId ?? req.ip ?? 'anon',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } },
  });
}

/** Mounted at /api/v1/webhooks in app.ts */
export const webhooksRouter = Router();

webhooksRouter.post('/deliveries/:id/replay', requireAuth, perUser(10), replayDeliveryController);
webhooksRouter.post('/:id/test', requireAuth, perUser(10), testWebhookController);
