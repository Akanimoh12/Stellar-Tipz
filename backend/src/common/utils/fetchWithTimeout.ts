import { logger } from "./logger.js";
import { getRemainingRequestBudgetMs, getRequestSignal } from "../middleware/requestContext.js";

/**
 * Timeout-aware fetch wrapper (issue #090, #1919).
 * - Merges an explicit timeout (AbortSignal.timeout) with an optional parent AbortSignal (client disconnect).
 * - Caps the outbound timeout to the remaining inbound request budget so an upstream
 *   call can never outlast the request handling it.
 * - Throws a TimeoutError-named DOMException on timeout so callers can distinguish upstream timeout from cancellation.
 */

export class OutboundTimeoutError extends DOMException {
  public readonly code = "OUTBOUND_TIMEOUT";
  public readonly isTimeout = true;

  constructor(message: string) {
    super(message, "TimeoutError");
    this.name = "OutboundTimeoutError";
  }
}

export interface FetchWithTimeoutOptions extends RequestInit {
  timeoutMs?: number;
  /** Parent signal (e.g. from Express req.signal) — aborting this aborts the fetch. */
  parentSignal?: AbortSignal;
}

/**
 * Performs a fetch with an explicit timeout and optional parent signal.
 * Uses AbortSignal.any when available to combine signals, otherwise manual AbortController.
 */
function resolveOutboundBudget(timeoutMs: number | undefined, parentSignal?: AbortSignal, operation = "operation"): { timeoutMs: number | undefined; parentSignal?: AbortSignal } {
  const remaining = getRemainingRequestBudgetMs();
  const effectiveParent = parentSignal ?? getRequestSignal();

  let budget = timeoutMs;
  if (remaining !== undefined) {
    // Reserve a small slice so the request middleware can return a clean 503.
    const bounded = remaining - 25;
    if (bounded <= 0) {
      throw new OutboundTimeoutError(`${operation} exceeded the remaining request budget`);
    }
    budget = budget === undefined ? bounded : Math.min(budget, bounded);
  }

  return { timeoutMs: budget, parentSignal: effectiveParent };
}

export async function fetchWithTimeout(
  url: string,
  options: FetchWithTimeoutOptions = {},
): Promise<Response> {
  const { timeoutMs, parentSignal, signal: explicitSignal, ...rest } = options;
  const budgeted = resolveOutboundBudget(timeoutMs, parentSignal, `fetch ${url}`);

  // Build timeout signal if requested
  const timeoutSignal = budgeted.timeoutMs ? AbortSignal.timeout(budgeted.timeoutMs) : undefined;

  // Merge signals: parentSignal + timeoutSignal + explicitSignal
  let combinedSignal: AbortSignal | undefined;
  const signals: AbortSignal[] = [];
  if (budgeted.parentSignal) signals.push(budgeted.parentSignal);
  if (timeoutSignal) signals.push(timeoutSignal);
  if (explicitSignal) signals.push(explicitSignal as AbortSignal);

  if (signals.length === 0) {
    combinedSignal = undefined;
  } else if (signals.length === 1) {
    combinedSignal = signals[0];
  } else {
    // Node 20+ supports AbortSignal.any; fallback to manual controller
    const anyFn = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
    if (typeof anyFn === "function") {
      combinedSignal = anyFn.call(AbortSignal, signals);
    } else {
      const controller = new AbortController();
      const onAbort = () => controller.abort((signals.find((s) => s.aborted)?.reason as Error) ?? new DOMException("Aborted", "AbortError"));
      for (const s of signals) {
        if (s.aborted) {
          onAbort();
          break;
        }
        s.addEventListener("abort", onAbort, { once: true });
      }
      combinedSignal = controller.signal;
    }
  }

  try {
    return await fetch(url, { ...rest, signal: combinedSignal });
  } catch (err) {
    // Normalise timeout vs cancellation for logging
    if (err instanceof DOMException) {
      if (err.name === "TimeoutError") {
        logger.warn({ url, timeoutMs: budgeted.timeoutMs }, "Upstream request timed out");
        throw new OutboundTimeoutError(`Upstream request timed out after ${budgeted.timeoutMs ?? 0}ms`);
      }
      if (err.name === "AbortError") {
        // Could be client disconnect — check parentSignal
        if (budgeted.parentSignal?.aborted) {
          logger.debug({ url }, "Upstream request aborted due to client disconnect");
        }
        throw err;
      }
    }
    throw err;
  }
}

/**
 * Wraps any promise with a timeout. Used for Soroban RPC calls that don't go through fetch directly.
 */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation = "operation"): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      const err = new DOMException(`${operation} timed out after ${timeoutMs}ms`, "TimeoutError");
      reject(err);
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([promise, timeoutPromise]);
    return result as T;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Wraps a promise with both timeout and parent signal cancellation.
 */
export async function withTimeoutAndSignal<T>(
  promise: Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
  operation = "operation",
): Promise<T> {
  const budgeted = resolveOutboundBudget(timeoutMs, parentSignal, operation);
  const effectiveTimeoutMs = budgeted.timeoutMs ?? timeoutMs;
  const effectiveParent = budgeted.parentSignal;

  if (effectiveParent?.aborted) {
    throw new DOMException("Aborted due to client disconnect", "AbortError");
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const abortPromise = effectiveParent
    ? new Promise<never>((_, reject) => {
        onAbort = () => reject(new DOMException("Aborted due to client disconnect", "AbortError"));
        effectiveParent.addEventListener("abort", onAbort, { once: true });
      })
    : null;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new OutboundTimeoutError(`${operation} timed out after ${effectiveTimeoutMs}ms`));
    }, effectiveTimeoutMs);
  });

  const race: Promise<T>[] = [promise as Promise<T>];
  // Trick: push timeout and abort as Promise<T> via type coercion
  (race as unknown as Promise<unknown>[]).push(timeoutPromise as unknown as Promise<T>);
  if (abortPromise) (race as unknown as Promise<unknown>[]).push(abortPromise as unknown as Promise<T>);

  try {
    return await Promise.race(race);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (effectiveParent && onAbort) effectiveParent.removeEventListener("abort", onAbort);
  }
}
