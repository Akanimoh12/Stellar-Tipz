import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request context made available to code running inside a request. */
export interface RequestContext {
  requestId: string;
  /** Absolute timestamp (ms since epoch) when the inbound request budget expires. */
  deadlineMs?: number;
  /** Aborts when the client disconnects or the inbound request times out. */
  signal?: AbortSignal;
}

const requestContextStorage = new AsyncLocalStorage<RequestContext>();

/**
 * Run `fn` with request context available via {@link getRequestId}.
 *
 * This is what lets the slow-query middleware correlate a slow database query
 * back to the HTTP request that triggered it, even though Prisma runs far
 * from the Express handler (issue #095).
 */
export function runWithRequestContext<T>(requestId: string, fn: () => T): T {
  return requestContextStorage.run({ requestId }, fn);
}

/** Update the active request context (e.g. to attach deadline/signal). */
export function patchRequestContext(patch: Partial<RequestContext>): void {
  const store = requestContextStorage.getStore();
  if (store) Object.assign(store, patch);
}

/** Returns the active request id, or `undefined` outside a request context. */
export function getRequestId(): string | undefined {
  return requestContextStorage.getStore()?.requestId;
}

/** Returns the remaining inbound request budget in ms, or `undefined` when unset. */
export function getRemainingRequestBudgetMs(): number | undefined {
  const { deadlineMs } = requestContextStorage.getStore() ?? {};
  if (deadlineMs === undefined) return undefined;
  return deadlineMs - Date.now();
}

/** Returns the active request abort signal, if any. */
export function getRequestSignal(): AbortSignal | undefined {
  return requestContextStorage.getStore()?.signal;
}
