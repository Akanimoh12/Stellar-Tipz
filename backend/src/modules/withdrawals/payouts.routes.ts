import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { makeExportController } from './payouts.controller.js';

/** Mounted at /api/v1/payouts in app.ts */
export const payoutsRouter = Router();

payoutsRouter.get('/export.csv', requireAuth, makeExportController());
