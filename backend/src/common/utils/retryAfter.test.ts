import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RequestTimeoutError,
  ServiceUnavailableError,
  TooManyRequestsError,
  BadRequestError,
} from '../errors/AppError.js';

const { mockRedis } = vi.hoisted(() => ({
  mockRedis: {
    zcount: vi.fn(),
    zadd: vi.fn(),
    expire: vi.fn(),
    zrangebyscore: vi.fn(),
  },
}));

vi.mock('../../db/redis.js', () => ({ redis: mockRedis }));
vi.mock('./logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const { errorHandler } = await import('../middleware/errorHandler.js');
const { createRateLimiter } = await import('../middleware/rateLimiter.js');
const { CircuitBreaker } = await import('./circuitBreaker.js');
const { createHealthRouter } = await import('../../modules/health/health.routes.js');
const { DEFAULT_RETRY_AFTER_SECONDS, applyRetryAfter } = await import('./retryAfter.js');

/** An app whose only route fails with `err`, handled by the real error handler. */
function failingApp(err: unknown, before?: (res: Response) => void) {
  const app = express();
  app.get('/boom', (_req: Request, res: Response, next: NextFunction) => {
    before?.(res);
    next(err);
  });
  app.use(errorHandler);
  return app;
}

describe('Retry-After on 429 and 503 responses (issue #1921)', () => {
  describe('error handler', () => {
    it('uses the estimate carried by a 429', async () => {
      const res = await request(failingApp(new TooManyRequestsError('slow down', { retryAfterSeconds: 12.2 }))).get('/boom');
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('13');
    });

    it('falls back to the 429 default when the error carries no estimate', async () => {
      const res = await request(failingApp(new TooManyRequestsError())).get('/boom');
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe(String(DEFAULT_RETRY_AFTER_SECONDS[429]));
    });

    it.each([
      ['ServiceUnavailableError', new ServiceUnavailableError('down')],
      ['RequestTimeoutError', new RequestTimeoutError()],
      ['upstream TimeoutError', new DOMException('upstream timed out', 'TimeoutError')],
    ])('sets the 503 default for %s', async (_name, err) => {
      const res = await request(failingApp(err)).get('/boom');
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe(String(DEFAULT_RETRY_AFTER_SECONDS[503]));
    });

    it('keeps a Retry-After already set upstream when the error has no estimate', async () => {
      const res = await request(
        failingApp(new ServiceUnavailableError('maintenance'), (r) => r.set('Retry-After', '120')),
      ).get('/boom');
      expect(res.headers['retry-after']).toBe('120');
    });

    it('leaves other statuses without Retry-After', async () => {
      const res = await request(failingApp(new BadRequestError('nope'))).get('/boom');
      expect(res.status).toBe(400);
      expect(res.headers['retry-after']).toBeUndefined();
    });

    it('never sends Retry-After below one second', () => {
      const res = { get: vi.fn(), set: vi.fn() } as unknown as Response;
      applyRetryAfter(res, 429, new TooManyRequestsError('x', { retryAfterSeconds: 0 }));
      expect(res.set).toHaveBeenCalledWith('Retry-After', '1');
    });
  });

  describe('circuit breaker', () => {
    afterEach(() => vi.useRealTimers());

    it('returns 503 with the time left until the breaker half-opens', async () => {
      vi.useFakeTimers({ now: 1_000_000 });
      const breaker = new CircuitBreaker(1, 30_000, 'Test upstream');
      await expect(breaker.call(() => Promise.reject(new Error('fail')))).rejects.toThrow('fail');

      vi.setSystemTime(1_000_000 + 10_000);
      const openError = await breaker.call(() => Promise.resolve('unused')).catch((e: unknown) => e);
      vi.useRealTimers();

      expect(openError).toBeInstanceOf(ServiceUnavailableError);
      const res = await request(failingApp(openError)).get('/boom');
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('20');
    });
  });

  describe('rate limiter', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      // The limiter is bypassed under NODE_ENV=test; exercise the real path.
      vi.stubEnv('NODE_ENV', 'development');
      vi.useFakeTimers({ now: 5_000_000, toFake: ['Date'] });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });

    function limitedApp() {
      const app = express();
      app.use(createRateLimiter({ windowMs: 60_000, maxRequests: 3, keyPrefix: 'rl:t:' }));
      app.get('/limited', (_req, res) => {
        res.json({ ok: true });
      });
      app.use(errorHandler);
      return app;
    }

    it('sets Retry-After to when the oldest request leaves the window', async () => {
      mockRedis.zcount.mockResolvedValue(3);
      // Oldest counted request was 20s ago, so a slot frees in 40s.
      mockRedis.zrangebyscore.mockResolvedValue(['member', String(5_000_000 - 20_000)]);

      const res = await request(limitedApp()).get('/limited');

      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('40');
      expect(mockRedis.zrangebyscore).toHaveBeenCalledWith(
        'rl:t:ip:::ffff:127.0.0.1',
        5_000_000 - 60_000,
        5_000_000,
        'WITHSCORES',
        'LIMIT',
        0,
        1,
      );
      expect(mockRedis.zadd).not.toHaveBeenCalled();
    });

    it('falls back to the full window when the window start cannot be read', async () => {
      mockRedis.zcount.mockResolvedValue(3);
      mockRedis.zrangebyscore.mockRejectedValue(new Error('redis hiccup'));

      const res = await request(limitedApp()).get('/limited');

      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('60');
    });

    it('does not set Retry-After on allowed requests', async () => {
      mockRedis.zcount.mockResolvedValue(0);
      mockRedis.zadd.mockResolvedValue(1);
      mockRedis.expire.mockResolvedValue(1);

      const res = await request(limitedApp()).get('/limited');

      expect(res.status).toBe(200);
      expect(res.headers['retry-after']).toBeUndefined();
    });
  });

  describe('readiness probe', () => {
    function healthApp(status: 'ok' | 'degraded' | 'fail') {
      const app = express();
      const service = {
        getLiveStatus: () => ({ status: 'ok' }),
        getReadyStatus: async () => ({ status }),
      };
      app.use('/health', createHealthRouter(service as never));
      return app;
    }

    it('sets Retry-After when the instance is not ready (503)', async () => {
      const res = await request(healthApp('fail')).get('/health/ready');
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe(String(DEFAULT_RETRY_AFTER_SECONDS[503]));
    });

    it('omits Retry-After when the instance is ready', async () => {
      const res = await request(healthApp('ok')).get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.headers['retry-after']).toBeUndefined();
    });
  });
});
