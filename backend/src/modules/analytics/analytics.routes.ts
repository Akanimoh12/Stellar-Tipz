import { Router } from 'express';
import { getEarningsController } from './analytics.controller.js';

/**
 * Analytics module router.
 * Mounted at /api/v1/analytics in app.ts
 */
export const analyticsRouter = Router();

/** Issue #1910 – time-bucketed earnings with timezone support. */
analyticsRouter.get('/earnings', getEarningsController);
