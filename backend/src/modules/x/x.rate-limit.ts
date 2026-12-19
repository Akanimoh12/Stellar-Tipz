import { ServiceUnavailableError } from "../../common/errors/AppError.js";
import { createCounter } from "../../common/observability/prometheus.js";

/**
 * A 429 whose reset is further away than this is not worth sleeping on inside
 * a request: the caller (the refresh queue) should wait it out instead.
 */
export const MAX_INLINE_RATE_LIMIT_WAIT_MS = 5_000;

/** X rate-limit windows are 15 minutes; used when a 429 carries no reset header. */
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1_000;

const xRateLimitedTotal = createCounter({
  name: "x_rate_limited_total",
  help: "X API 429 responses by handling outcome (issue #1932)",
  labelNames: ["outcome"] as const,
});

/** Records a 429: `retried` when handled inline, `surfaced` when passed to the caller. */
export function recordXRateLimited(outcome: "retried" | "surfaced"): void {
  xRateLimitedTotal.inc({ outcome });
}

/** The X API rejected the call with 429; carries when the quota resets. */
export class XRateLimitError extends ServiceUnavailableError {
  constructor(
    message: string,
    /** When the quota resets, or null if X did not say. */
    readonly resetAt: Date | null,
  ) {
    super(message);
    this.name = "XRateLimitError";
  }
}

/**
 * Reads when a 429 lifts: `x-rate-limit-reset` (epoch seconds) wins, then
 * `retry-after` (seconds). Returns null when neither header is usable.
 */
export function parseRateLimitReset(headers: Headers | undefined, now = Date.now()): Date | null {
  const reset = Number.parseInt(headers?.get("x-rate-limit-reset") ?? "", 10);
  if (Number.isFinite(reset)) return new Date(reset * 1_000);

  const retryAfter = Number.parseInt(headers?.get("retry-after") ?? "", 10);
  if (Number.isFinite(retryAfter)) return new Date(now + retryAfter * 1_000);

  return null;
}

/** Whether a 429 is short enough to wait out in-process rather than surface. */
export function shouldRetryInline(resetAt: Date | null, now = Date.now()): boolean {
  return resetAt === null || resetAt.getTime() - now <= MAX_INLINE_RATE_LIMIT_WAIT_MS;
}
