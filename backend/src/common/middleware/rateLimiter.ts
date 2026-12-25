import type { NextFunction, Request, Response } from 'express';
import { redis } from '../../db/redis.js';
import { logger } from '../utils/logger.js';
import { TooManyRequestsError } from '../errors/AppError.js';

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  methods?: string[];
  skip?: (req: Request) => boolean;
}

const DEFAULT_CONFIG: RateLimitConfig = {
  windowMs: 15 * 60 * 1000,
  maxRequests: 100,
  keyPrefix: 'rl:',
};

/**
 * Seconds until the oldest request in the sliding window ages out and frees a
 * slot (issue #1921). Falls back to the full window if it cannot be read.
 */
async function secondsUntilSlotFrees(
  key: string,
  windowStart: number,
  now: number,
  windowMs: number,
): Promise<number> {
  try {
    const [, oldestScore] = await redis.zrangebyscore(key, windowStart, now, 'WITHSCORES', 'LIMIT', 0, 1);
    const oldest = Number(oldestScore);
    if (Number.isFinite(oldest)) {
      return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    }
  } catch (err) {
    logger.warn({ err, key }, 'Rate limiter could not read window start; using full window for Retry-After');
  }
  return Math.ceil(windowMs / 1000);
}

export function createRateLimiter(config: Partial<RateLimitConfig> = {}) {
  const finalConfig = { ...DEFAULT_CONFIG, ...config };

  return async (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const setRateLimitHeaders = (count = 0) => {
      res.set('RateLimit-Limit', String(finalConfig.maxRequests));
      res.set('RateLimit-Remaining', String(Math.max(0, finalConfig.maxRequests - count - 1)));
      res.set('RateLimit-Reset', String(Math.ceil((now + finalConfig.windowMs) / 1000)));
      res.set('X-RateLimit-Limit', String(finalConfig.maxRequests));
      res.set('X-RateLimit-Remaining', String(Math.max(0, finalConfig.maxRequests - count - 1)));
      res.set('X-RateLimit-Reset', String(Math.ceil((now + finalConfig.windowMs) / 1000)));
    };

    // Set headers before skips and before Redis access so every response has
    // client back-off information, including health checks and Redis errors.
    setRateLimitHeaders();

    // In test env, bypass rate limiting to keep tests deterministic and avoid
    // cross-test pollution via shared Redis state.
    if (process.env.NODE_ENV === 'test') {
      return next();
    }

    if (
      (finalConfig.methods && !finalConfig.methods.includes(req.method)) ||
      finalConfig.skip?.(req)
    ) {
      return next();
    }

    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const identity = (req as Record<string, any>).auth?.userId ?? (req as Record<string, any>).user?.id;
      const subject = identity ? `user:${identity}` : `ip:${ip}`;
      const key = `${finalConfig.keyPrefix}${subject}`;
      const windowStart = now - finalConfig.windowMs;

      const count = await redis.zcount(key, windowStart, now);
      setRateLimitHeaders(count);

      if (count >= finalConfig.maxRequests) {
        const retryAfterSeconds = await secondsUntilSlotFrees(key, windowStart, now, finalConfig.windowMs);
        logger.warn({ subject, count, limit: finalConfig.maxRequests, retryAfterSeconds }, 'Rate limit exceeded');
        return next(new TooManyRequestsError('Rate limit exceeded', { retryAfterSeconds }));
      }

      await redis.zadd(key, now, `${now}-${Math.random()}`);
      await redis.expire(key, Math.ceil(finalConfig.windowMs / 1000));

      next();
    } catch (error) {
      logger.error({ error }, 'Rate limiter error');
      next(error);
    }
  };
}

export const globalRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 1000,
  keyPrefix: 'rl:global:',
  skip: (req) => req.path === '/health' || req.path.endsWith('/health'),
});

export const mutationRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'rl:mutation:',
  methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
  skip: (req) => req.path === '/health' || req.path.endsWith('/health'),
});

export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'rl:auth:',
});

export const ipfsUploadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'rl:ipfs-upload:',
});

export const searchRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  keyPrefix: 'rl:search:',
});
