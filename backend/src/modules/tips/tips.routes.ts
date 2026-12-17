import { Router } from "express";
import { env } from "../../config/env.js";
import { mergeOpenApiPaths } from "../../docs/openapi.js";
import {
  getTipByTxController,
  getTopSupportersController,
} from "./tips.controller.js";

/** Mounted at /api/v1/tips */
export const tipsRouter = Router();
tipsRouter.get("/by-tx/:hash", getTipByTxController);

/** Mounted at /api/v1/creators */
export const creatorsRouter = Router();
creatorsRouter.get("/:id/top-supporters", getTopSupportersController);

mergeOpenApiPaths({
  [`${env.API_BASE_PATH}/tips/by-tx/{hash}`]: {
    get: {
      tags: ["Tips"],
      summary: "Get a tip by transaction hash",
      parameters: [
        { name: "hash", in: "path", required: true, schema: { type: "string", pattern: "^[0-9a-fA-F]{64}$" } },
      ],
      responses: {
        "200": { description: "Serialized tip with `indexed: true` and its `status` (PENDING, CONFIRMED, FAILED)" },
        "400": { description: "Malformed transaction hash" },
        "404": { description: "Unknown or not yet indexed; `error.details.indexed` is false" },
      },
    },
  },
  [`${env.API_BASE_PATH}/creators/{id}/top-supporters`]: {
    get: {
      tags: ["Tips"],
      summary: "Top supporters of a creator",
      description: "Ranked by confirmed tip volume. Anonymous tippers are masked. Cached for 5 minutes.",
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } },
        { name: "period", in: "query", schema: { type: "string", enum: ["WEEKLY", "MONTHLY", "ALL_TIME"], default: "ALL_TIME" } },
        { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 10 } },
      ],
      responses: { "200": { description: "Ranked supporters" }, "404": { description: "Creator not found" } },
    },
  },
});
