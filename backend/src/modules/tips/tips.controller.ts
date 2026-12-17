import type { NextFunction, Request, Response } from "express";
import {
  creatorIdParamSchema,
  topSupportersQuerySchema,
  txHashParamSchema,
} from "./tips.schema.js";
import { getTipByTxHash, getTopSupporters } from "./tips.service.js";

/** GET /tips/by-tx/:hash */
export async function getTipByTxController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { hash } = txHashParamSchema.parse(req.params);
    res.json(await getTipByTxHash(hash));
  } catch (error) {
    next(error);
  }
}

/** GET /creators/:id/top-supporters?period=&limit= */
export async function getTopSupportersController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const { id } = creatorIdParamSchema.parse(req.params);
    const { period, limit } = topSupportersQuerySchema.parse(req.query);
    res.set("Cache-Control", "public, max-age=300");
    res.json(await getTopSupporters(id, period, limit));
  } catch (error) {
    next(error);
  }
}
