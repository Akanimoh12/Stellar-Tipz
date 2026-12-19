import type { NextFunction, Request, Response } from 'express';
import { resolveAdminActor } from '../admin/admin.middleware.js';
import { logAuditAction } from '../admin/admin.service.js';
import {
  createFlagSchema,
  evaluateFlagsQuerySchema,
  flagKeyParamSchema,
  updateFlagSchema,
} from './flags.schema.js';
import * as flagsService from './flags.service.js';

/** GET /flags — flags evaluated for the caller (token user id, else `?userId=`). */
export async function getFlagsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { userId: queryUserId } = evaluateFlagsQuerySchema.parse(req.query);
    const userId = req.auth?.userId ?? queryUserId;
    const flags = await flagsService.evaluateFlagsForUser(userId);

    // The body depends on the caller, so it may only be cached privately.
    res.set({ 'Cache-Control': 'private, max-age=60', Vary: 'Authorization' });
    res.status(200).json(flags);
  } catch (err) {
    next(err);
  }
}

export async function listFlagsController(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    res.status(200).json({ data: await flagsService.listFlags() });
  } catch (err) {
    next(err);
  }
}

export async function createFlagController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = resolveAdminActor(req);
    const flag = await flagsService.createFlag(createFlagSchema.parse(req.body));
    await logAuditAction(actor, 'admin.flags.create', flag.key, { after: flag });
    res.status(201).json({ data: flag });
  } catch (err) {
    next(err);
  }
}

export async function updateFlagController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = resolveAdminActor(req);
    const { key } = flagKeyParamSchema.parse(req.params);
    const before = await flagsService.getFlag(key);
    const after = await flagsService.updateFlag(key, updateFlagSchema.parse(req.body));
    await logAuditAction(actor, 'admin.flags.update', key, { before, after });
    res.status(200).json({ data: after });
  } catch (err) {
    next(err);
  }
}

export async function deleteFlagController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = resolveAdminActor(req);
    const { key } = flagKeyParamSchema.parse(req.params);
    const before = await flagsService.getFlag(key);
    await flagsService.deleteFlag(key);
    await logAuditAction(actor, 'admin.flags.delete', key, { before });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}
