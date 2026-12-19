import { z } from 'zod';

/** Dotted lowercase keys, matching the frontend's VITE_FLAG_* naming (e.g. `tips.new_flow`). */
const flagKey = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, 'key must be lowercase letters, digits, ".", "_" or "-"');

const rolloutPercentage = z.number().int().min(0).max(100);

export const createFlagSchema = z
  .object({
    key: flagKey,
    description: z.string().max(500).optional(),
    enabled: z.boolean().default(false),
    rolloutPercentage: rolloutPercentage.default(100),
  })
  .strict();

export const updateFlagSchema = z
  .object({
    description: z.string().max(500).nullable().optional(),
    enabled: z.boolean().optional(),
    rolloutPercentage: rolloutPercentage.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

export const flagKeyParamSchema = z.object({ key: flagKey });

/** `userId` lets unauthenticated clients (the frontend flag service) bucket themselves. */
export const evaluateFlagsQuerySchema = z.object({ userId: z.string().min(1).max(128).optional() });
