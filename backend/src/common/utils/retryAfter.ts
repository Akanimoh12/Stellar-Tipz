import type { Response } from 'express';

/**
 * `Retry-After` support for 429 and 503 responses (issue #1921).
 *
 * Every 429 and 503 tells the client when to retry. An error can carry its own
 * estimate as `details.retryAfterSeconds` (the rate limiter's window, a circuit
 * breaker's remaining open time); otherwise the default for the status is used.
 */

/** Fallback wait, in seconds, when a 429/503 carries no better estimate. */
export const DEFAULT_RETRY_AFTER_SECONDS = {
  429: 60,
  503: 30,
} as const;

type RetryableStatus = keyof typeof DEFAULT_RETRY_AFTER_SECONDS;

function isRetryableStatus(status: number): status is RetryableStatus {
  return status === 429 || status === 503;
}

/** Reads `details.retryAfterSeconds` from an error, if it is a usable number. */
export function retryAfterSecondsOf(err: unknown): number | undefined {
  const details = (err as { details?: unknown } | null | undefined)?.details;
  const seconds = (details as { retryAfterSeconds?: unknown } | null | undefined)?.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : undefined;
}

/** Sets `Retry-After` in whole seconds, never less than 1. */
export function setRetryAfter(res: Response, seconds: number): void {
  res.set('Retry-After', String(Math.max(1, Math.ceil(seconds))));
}

/**
 * Ensures a 429 or 503 response carries `Retry-After`. The error's own estimate
 * wins; a header already set upstream is kept; otherwise the status default is
 * used. Other statuses are left untouched.
 */
export function applyRetryAfter(res: Response, status: number, err?: unknown): void {
  if (!isRetryableStatus(status)) return;
  const hinted = retryAfterSecondsOf(err);
  if (hinted !== undefined) {
    setRetryAfter(res, hinted);
  } else if (!res.get('Retry-After')) {
    setRetryAfter(res, DEFAULT_RETRY_AFTER_SECONDS[status]);
  }
}
