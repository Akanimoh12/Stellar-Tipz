import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fetchWithTimeout, OutboundTimeoutError, withTimeoutAndSignal } from '../src/common/utils/fetchWithTimeout.js';
import { patchRequestContext, runWithRequestContext } from '../src/common/middleware/requestContext.js';

describe('outbound timeout budget (issue #1919)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('caps outbound timeout to the remaining request budget', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init: any) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      }) as any;
    });

    const promise = runWithRequestContext('req-1', async () => {
      patchRequestContext({ deadlineMs: Date.now() + 100 });
      return fetchWithTimeout('https://rpc.example.test', { timeoutMs: 5_000 });
    });

    const assertion = expect(promise).rejects.toMatchObject({
      name: 'OutboundTimeoutError',
      code: 'OUTBOUND_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('fails fast when the request budget is already exhausted', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok') as any);

    await expect(
      runWithRequestContext('req-2', async () => {
        patchRequestContext({ deadlineMs: Date.now() - 1 });
        return fetchWithTimeout('https://rpc.example.test', { timeoutMs: 5_000 });
      }),
    ).rejects.toBeInstanceOf(OutboundTimeoutError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('bounds wrapped RPC promises by the remaining request budget', async () => {
    const never = new Promise<string>(() => {});

    const promise = runWithRequestContext('req-3', async () => {
      patchRequestContext({ deadlineMs: Date.now() + 80 });
      return withTimeoutAndSignal(never, 5_000, undefined, 'RPC call');
    });

    const assertion = expect(promise).rejects.toMatchObject({
      name: 'OutboundTimeoutError',
      code: 'OUTBOUND_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });
});
