import { logger } from '../../common/utils/logger.js';

export type DependencyName = 'postgres' | 'redis' | 'soroban-rpc' | 'indexer';

export type HealthCheckResult = {
  name: DependencyName;
  status: 'pass' | 'degraded' | 'fail';
  durationMs: number;
  message?: string;
  details?: Record<string, unknown>;
};

export type HealthResponse = {
  status: 'pass' | 'degraded' | 'fail';
  checks: HealthCheckResult[];
  timestamp: string;
};

export type HealthDependencies = Record<DependencyName, () => Promise<unknown>>;

export type HealthService = {
  getLiveStatus: () => HealthResponse;
  getReadyStatus: () => Promise<HealthResponse>;
};

type HealthServiceOptions = {
  checkTimeoutMs?: number;
  cacheTtlMs?: number;
};

const DEFAULT_CHECK_TIMEOUT_MS = 3_000;
const DEFAULT_CACHE_TTL_MS = 5_000;

class HealthCheckTimeoutError extends Error {}

/**
 * Error thrown by a dependency probe when it wants to surface a specific
 * failure reason and structured diagnostic details in the health payload.
 */
export class HealthCheckError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'HealthCheckError';
    this.details = details;
  }
}

/**
 * Returned (not thrown) by a dependency probe that is still working but outside
 * its healthy envelope, e.g. a slow or nearly full Redis. Readiness reports
 * `degraded` and keeps serving 200 so orchestrators do not pull the instance.
 */
export class HealthCheckDegraded {
  constructor(
    readonly message: string,
    readonly details?: Record<string, unknown>,
  ) {}
}

function isDetailsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function runWithTimeout(
  check: () => Promise<unknown>,
  name: DependencyName,
  timeoutMs: number,
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      Promise.resolve().then(check),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new HealthCheckTimeoutError(`${name} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** Creates an isolated health checker with bounded, briefly cached dependency probes. */
export function createHealthService(
  dependencies: HealthDependencies,
  options: HealthServiceOptions = {},
): HealthService {
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  let cachedReady: { result: HealthResponse; expiresAt: number } | undefined;
  let inFlightReady: Promise<HealthResponse> | undefined;

  async function checkDependency(name: DependencyName): Promise<HealthCheckResult> {
    const startedAt = Date.now();

    try {
      const result = await runWithTimeout(dependencies[name], name, checkTimeoutMs);
      if (result instanceof HealthCheckDegraded) {
        logger.warn({ dependency: name, ...result.details }, result.message);
        return {
          name,
          status: 'degraded',
          durationMs: Date.now() - startedAt,
          message: result.message,
          ...(result.details ? { details: result.details } : {}),
        };
      }
      return {
        name,
        status: 'pass',
        durationMs: Date.now() - startedAt,
        ...(isDetailsRecord(result) ? { details: result } : {}),
      };
    } catch (error) {
      logger.warn({ err: error, dependency: name }, 'Readiness dependency check failed');
      const message =
        error instanceof HealthCheckTimeoutError || error instanceof HealthCheckError
          ? error.message
          : `${name} is unavailable`;
      const details =
        error instanceof HealthCheckError && error.details ? { details: error.details } : {};

      return {
        name,
        status: 'fail',
        durationMs: Date.now() - startedAt,
        message,
        ...details,
      };
    }
  }

  async function runReadyChecks(): Promise<HealthResponse> {
    const names: DependencyName[] = ['postgres', 'redis', 'soroban-rpc', 'indexer'];
    const checks = await Promise.all(names.map(checkDependency));

    const status = checks.some((check) => check.status === 'fail')
      ? 'fail'
      : checks.some((check) => check.status === 'degraded')
        ? 'degraded'
        : 'pass';

    return {
      status,
      checks,
      timestamp: new Date().toISOString(),
    };
  }

  return {
    getLiveStatus: () => ({
      status: 'pass',
      checks: [],
      timestamp: new Date().toISOString(),
    }),

    getReadyStatus: async () => {
      if (cachedReady && Date.now() < cachedReady.expiresAt) return cachedReady.result;
      if (inFlightReady) return inFlightReady;

      inFlightReady = runReadyChecks()
        .then((result) => {
          cachedReady = { result, expiresAt: Date.now() + cacheTtlMs };
          return result;
        })
        .finally(() => {
          inFlightReady = undefined;
        });

      return inFlightReady;
    },
  };
}
