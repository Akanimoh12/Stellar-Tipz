/**
 * In-memory idempotency store for payout submissions (issue #1898).
 *
 * A key is mapped to exactly one in-flight or completed operation. Concurrent
 * requests with the same key wait for the first result instead of starting a
 * second on-chain submission; subsequent replays return the stored result.
 *
 * This is process-local by design. For multi-instance deployments, persist the
 * same records in the `PayoutIdempotency` Prisma model (see the migration under
 * prisma/migrations/20261217142000_add_payout_idempotency) and replace this
 * store with a DB-backed implementation using a unique key constraint.
 */

export interface IdempotentResult<T> {
  result: T;
  replayed: boolean;
}

type Entry<T> =
  | { status: 'pending'; promise: Promise<T> }
  | { status: 'done'; value: T }
  | { status: 'failed'; error: unknown };

const store = new Map<string, Entry<unknown>>();

export function clearIdempotencyStore(): void {
  store.clear();
}

export function hasIdempotencyRecord(key: string): boolean {
  return store.has(key);
}

/**
 * Runs `operation` at most once per key. No key means no idempotency wrapper —
 * the operation runs directly and is reported as a fresh result.
 */
export async function withIdempotency<T>(
  key: string | undefined,
  operation: () => Promise<T>,
): Promise<IdempotentResult<T>> {
  if (!key) {
    return { result: await operation(), replayed: false };
  }

  const existing = store.get(key);
  if (existing?.status === 'pending') {
    return { result: (await existing.promise) as T, replayed: true };
  }
  if (existing?.status === 'done') {
    return { result: existing.value as T, replayed: true };
  }
  if (existing?.status === 'failed') {
    throw existing.error;
  }

  const promise = operation().then(
    (value) => {
      store.set(key, { status: 'done', value });
      return value;
    },
    (error: unknown) => {
      store.set(key, { status: 'failed', error });
      throw error;
    },
  );
  store.set(key, { status: 'pending', promise });

  const result = await promise;
  return { result, replayed: false };
}
