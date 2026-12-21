import { z } from 'zod';

/**
 * Contract bounds (mirrors the Soroban contract exactly):
 *   fee_bps:                 u32 in [0, 1000]   (max 10%)
 *   min_tip_amount:          i128 >= 0           (stroops, string representation)
 *   min_withdrawal_amount:   i128 >= 0           (stroops, string representation)
 *   paused:                  bool
 */

/** A non-negative integer as a decimal string, representing a stroops i128 value. */
const stroopsString = z
  .string()
  .regex(/^\d+$/, 'Must be a non-negative integer string (stroops)')
  .refine((s) => {
    try {
      const n = BigInt(s);
      return n >= 0n;
    } catch {
      return false;
    }
  }, 'Must be a non-negative integer');

/** Why the change is being made; recorded on the audit entry (issue #1923). */
export const reasonSchema = z
  .string({ required_error: 'reason is required' })
  .trim()
  .min(3, 'reason must be at least 3 characters')
  .max(500, 'reason must be at most 500 characters');

// ── Prepare schemas ───────────────────────────────────────────────────────────

export const prepareSetFeeSchema = z.object({
  /** New fee in basis points. Contract bound: 0–1000 (max 10%). */
  feeBps: z.number().int().min(0).max(1000, 'fee_bps must be ≤ 1000 (10%)'),
}).strict();

export const prepareSetMinTipAmountSchema = z.object({
  /** New minimum tip amount in stroops (>= 0). */
  amount: stroopsString,
}).strict();

export const prepareSetMinWithdrawalAmountSchema = z.object({
  /** New minimum withdrawal amount in stroops (>= 0). */
  amount: stroopsString,
}).strict();

export const preparePauseSchema = z.object({
  /** true = pause, false = unpause. */
  paused: z.boolean(),
}).strict();

// ── Submit schemas ────────────────────────────────────────────────────────────

export const submitSetFeeSchema = z.object({
  feeBps: z.number().int().min(0).max(1000, 'fee_bps must be ≤ 1000 (10%)'),
  signedTxXdr: z.string().min(1, 'signedTxXdr is required'),
  reason: reasonSchema,
}).strict();

export const submitSetMinTipAmountSchema = z.object({
  amount: stroopsString,
  signedTxXdr: z.string().min(1, 'signedTxXdr is required'),
  reason: reasonSchema,
}).strict();

export const submitSetMinWithdrawalAmountSchema = z.object({
  amount: stroopsString,
  signedTxXdr: z.string().min(1, 'signedTxXdr is required'),
  reason: reasonSchema,
}).strict();

export const submitPauseSchema = z.object({
  paused: z.boolean(),
  signedTxXdr: z.string().min(1, 'signedTxXdr is required'),
  reason: reasonSchema,
}).strict();

// ── Maintenance mode (issue #1922) ────────────────────────────────────────────

export const setMaintenanceSchema = z.object({
  /** true blocks every non-GET route with 503; false restores writes. */
  enabled: z.boolean(),
  reason: reasonSchema,
}).strict();

// ── Config audit query (issue #1923) ─────────────────────────────────────────

export const listConfigAuditLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.string().optional(),
  actorId: z.string().optional(),
  target: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).strict().refine(
  ({ from, to }) => from === undefined || to === undefined || from <= to,
  { message: 'from must be earlier than or equal to to' },
);

// ── Types ─────────────────────────────────────────────────────────────────────

export type PrepareSetFeeInput = z.infer<typeof prepareSetFeeSchema>;
export type PrepareSetMinTipAmountInput = z.infer<typeof prepareSetMinTipAmountSchema>;
export type PrepareSetMinWithdrawalAmountInput = z.infer<typeof prepareSetMinWithdrawalAmountSchema>;
export type PreparePauseInput = z.infer<typeof preparePauseSchema>;

export type SubmitSetFeeInput = z.infer<typeof submitSetFeeSchema>;
export type SubmitSetMinTipAmountInput = z.infer<typeof submitSetMinTipAmountSchema>;
export type SubmitSetMinWithdrawalAmountInput = z.infer<typeof submitSetMinWithdrawalAmountSchema>;
export type SubmitPauseInput = z.infer<typeof submitPauseSchema>;

export type SetMaintenanceInput = z.infer<typeof setMaintenanceSchema>;
