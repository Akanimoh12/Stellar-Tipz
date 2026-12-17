import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { AuthPayload } from "../auth/auth.types.js";
import { getWithdrawalTimeline } from "./withdrawals.service.js";

const idParamSchema = z.object({ id: z.string().min(1) });

/** GET /withdrawals/:id/timeline */
export async function getWithdrawalTimelineController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { id } = idParamSchema.parse(req.params);
    const auth = req.auth as AuthPayload;
    res.json(await getWithdrawalTimeline(id, auth.userId, auth.role === "admin"));
  } catch (error) {
    next(error);
  }
}
