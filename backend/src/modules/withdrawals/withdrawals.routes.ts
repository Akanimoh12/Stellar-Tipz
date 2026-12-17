import { Router } from "express";
import { env } from "../../config/env.js";
import { mergeOpenApiPaths } from "../../docs/openapi.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { getWithdrawalTimelineController } from "./withdrawals.controller.js";

/** Mounted at /api/v1/withdrawals */
export const withdrawalsRouter = Router();
withdrawalsRouter.get("/:id/timeline", requireAuth, getWithdrawalTimelineController);

mergeOpenApiPaths({
  [`${env.API_BASE_PATH}/withdrawals/{id}/timeline`]: {
    get: {
      tags: ["Withdrawals"],
      summary: "Withdrawal status timeline",
      description:
        "Every status transition (requested → submitted → confirmed | failed) in order, with timestamps. The tx hash is included once submitted. Owner or admin only.",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": { description: "Timeline" },
        "401": { description: "Unauthenticated" },
        "403": { description: "Not the owner" },
        "404": { description: "Withdrawal not found" },
      },
    },
  },
});
