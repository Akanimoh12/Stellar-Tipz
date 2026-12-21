import { z } from "zod";

/**
 * Scopes that can be granted when an API key is created. Any other value is rejected,
 * so a key can only carry scopes that are defined here (default deny).
 */
export const API_KEY_SCOPES = ["tips:read", "webhooks:manage", "analytics:read"] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const createApiKeySchema = z.object({
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, "At least one scope is required"),
  expiresAt: z.string().datetime().optional(),
}).strict();

export const rotateApiKeySchema = z.object({
  gracePeriodMinutes: z.coerce.number().int().positive().max(10080).optional(),
}).strict();

export const apiKeyIdParamSchema = z.object({
  id: z.string().min(1, "API key ID is required"),
}).strict();

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
export type RotateApiKeyInput = z.infer<typeof rotateApiKeySchema>;
export type ApiKeyIdParam = z.infer<typeof apiKeyIdParamSchema>;
