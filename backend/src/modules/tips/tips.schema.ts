import { z } from 'zod';

const tipMessageRegex = /^[\w\s.,!?'"@#$%&*()\-+=[\]{}:;<>/\\|`~\u00C0-\u024F]*$/u;

/** Amount filters are stroops (strings, so large values never lose precision). */
export const stroopsAmountSchema = z
  .string()
  .regex(/^\d+$/, 'Amount must be a string of digits (stroops)');

export const tipDateSchema = z.string().datetime('Invalid date (must be ISO 8601)');

/** `from`/`to` take precedence over the legacy `startDate`/`endDate` aliases. */
export function validTipDateRange(query: {
  from?: string;
  to?: string;
  startDate?: string;
  endDate?: string;
}): boolean {
  const from = query.from ?? query.startDate;
  const to = query.to ?? query.endDate;
  return !from || !to || new Date(from) <= new Date(to);
}

export function validTipAmountRange(query: {
  minAmount?: string;
  maxAmount?: string;
}): boolean {
  const { minAmount, maxAmount } = query;
  return (
    minAmount === undefined ||
    maxAmount === undefined ||
    BigInt(minAmount) <= BigInt(maxAmount)
  );
}

export const tipMessageSchema = z
  .string()
  .max(280, 'Message must be at most 280 characters')
  .regex(tipMessageRegex, 'Message contains disallowed characters')
  .optional();

export const submitTipSchema = z.object({
  signedTxXdr: z.string().min(1, 'Signed transaction XDR is required'),
}).strict();

export type SubmitTipInput = z.infer<typeof submitTipSchema>;

export interface SubmitTipResult {
  txHash: string;
  ledger: number;
  tipId: string;
  status: string;
}

export const prepareTipSchema = z.object({
  from: z.string().regex(/^G[A-Z2-7]{55}$/, 'Invalid sender Stellar address'),
  to: z.string().regex(/^G[A-Z2-7]{55}$/, 'Invalid recipient Stellar address'),
  amount: z.string().regex(/^\d+$/, 'Amount must be a string of digits (stroops)'),
  message: tipMessageSchema,
}).strict();

export type PrepareTipInput = z.infer<typeof prepareTipSchema>;

/** Path params for `GET /tips/:id`. */
export const tipIdParamSchema = z.object({
  id: z.string().cuid('Invalid tip id'),
}).strict();

export type TipIdParam = z.infer<typeof tipIdParamSchema>;

/** Path params for `GET /profiles/:username/tips`. */
export const usernameParamSchema = z.object({
  username: z.string().min(1, 'Username is required').max(50),
}).strict();

export type UsernameParam = z.infer<typeof usernameParamSchema>;

/** Cursor pagination query for tip list endpoints. */
export const tipsListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1, 'Invalid cursor').optional(),
  offset: z.coerce.number().int().min(0).optional(),
  tokenCode: z.string().max(10).optional(),
  minAmount: stroopsAmountSchema.optional(),
  maxAmount: stroopsAmountSchema.optional(),
  from: tipDateSchema.optional(),
  to: tipDateSchema.optional(),
  startDate: tipDateSchema.optional(),
  endDate: tipDateSchema.optional(),
}).strict().refine((query) => query.cursor === undefined || query.offset === undefined, {
  message: 'cursor and offset cannot be used together',
}).refine(validTipAmountRange, {
  message: 'minAmount cannot be greater than maxAmount',
}).refine(validTipDateRange, {
  message: 'from cannot be after to',
});

export type TipsListQuery = z.infer<typeof tipsListQuerySchema>;

/** Query params for `GET /tips` — filterable list of tips. */
export const getTipsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1, 'Invalid cursor').optional(),
  offset: z.coerce.number().int().min(0).optional(),
  address: z.string().regex(/^G[A-Z2-7]{55}$/, 'Invalid Stellar address').optional(),
  direction: z.enum(['sent', 'received']).optional(),
  tokenCode: z.string().max(10).optional(),
  minAmount: stroopsAmountSchema.optional(),
  maxAmount: stroopsAmountSchema.optional(),
  from: tipDateSchema.optional(),
  to: tipDateSchema.optional(),
  startDate: tipDateSchema.optional(),
  endDate: tipDateSchema.optional(),
  aggregate: z.enum(['creator']).optional(),
}).strict().refine((query) => query.cursor === undefined || query.offset === undefined, {
  message: 'cursor and offset cannot be used together',
}).refine(validTipAmountRange, {
  message: 'minAmount cannot be greater than maxAmount',
}).refine(validTipDateRange, {
  message: 'from cannot be after to',
});

export type GetTipsQuery = z.infer<typeof getTipsQuerySchema>;

/** Body for `POST /tips` — record an on-chain tip (idempotent by txHash). */
export const recordTipSchema = z.object({
  txHash: z.string().min(1, 'txHash is required'),
  ledger: z.number().int().positive('Ledger must be a positive integer'),
  fromAddress: z.string().regex(/^G[A-Z2-7]{55}$/, 'Invalid sender Stellar address'),
  toAddress: z.string().regex(/^G[A-Z2-7]{55}$/, 'Invalid recipient Stellar address'),
  amountStroops: z.string().regex(/^\d+$/, 'Amount must be a string of digits (stroops)'),
  message: z.string().max(280).optional(),
}).strict();

export type RecordTipInput = z.infer<typeof recordTipSchema>;

/** Path params for `PATCH /tips/:txHash/confirm`. */
export const confirmTipParamSchema = z.object({
  txHash: z.string().min(1, 'txHash is required'),
}).strict();

export type ConfirmTipParam = z.infer<typeof confirmTipParamSchema>;

/** Path params for `GET /tips/:txHash/receipt`. */
export const receiptParamSchema = z.object({
  txHash: z.string().min(1, 'txHash is required'),
}).strict();

export type ReceiptParam = z.infer<typeof receiptParamSchema>;

/** Path params for `GET /tips/by-tx/:hash`. Stellar tx hashes are 64 hex chars. */
export const txHashParamSchema = z.object({
  hash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'Transaction hash must be 64 hex characters')
    .transform((h) => h.toLowerCase()),
}).strict();

export const topSupportersPeriods = ['WEEKLY', 'MONTHLY', 'ALL_TIME'] as const;
export type TopSupportersPeriod = (typeof topSupportersPeriods)[number];

/** Query for `GET /creators/:id/top-supporters`. */
export const topSupportersQuerySchema = z.object({
  period: z
    .string()
    .optional()
    .transform((p) => (p ?? 'ALL_TIME').toUpperCase())
    .pipe(z.enum(topSupportersPeriods)),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const creatorIdParamSchema = z.object({ id: z.string().min(1) });
