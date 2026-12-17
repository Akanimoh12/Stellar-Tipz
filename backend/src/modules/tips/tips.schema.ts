import { z } from "zod";

/** Stellar transaction hashes are 32-byte SHA-256 digests, hex-encoded (64 chars). */
export const txHashParamSchema = z.object({
  hash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Transaction hash must be 64 hex characters")
    .transform((h) => h.toLowerCase()),
});

export const topSupportersPeriods = ["WEEKLY", "MONTHLY", "ALL_TIME"] as const;

export const topSupportersQuerySchema = z.object({
  period: z
    .string()
    .optional()
    .transform((p) => (p ?? "ALL_TIME").toUpperCase())
    .pipe(z.enum(topSupportersPeriods)),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const creatorIdParamSchema = z.object({ id: z.string().min(1) });

export type TopSupportersPeriod = (typeof topSupportersPeriods)[number];
