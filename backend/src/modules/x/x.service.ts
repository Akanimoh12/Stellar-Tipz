import { prisma } from "../../db/prisma.js";
import { env } from "../../config/env.js";
import { config } from "../../config/index.js";
import { logger } from "../../common/utils/logger.js";
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
} from "../../common/errors/AppError.js";
import { xCircuitBreaker } from "./x.circuit-breaker.js";
import { fetchWithTimeout } from "../../common/utils/fetchWithTimeout.js";
import { createSystemNotification } from "../notifications/notifications.service.js";
import {
  XRateLimitError,
  parseRateLimitReset,
  recordXRateLimited,
  shouldRetryInline,
} from "./x.rate-limit.js";
import type {
  XAccountMetrics,
  XApiUserResponse,
  FetchXMetricsOptions,
} from "./x.types.js";

/**
 * X API client for fetching user metrics with rate limit handling,
 * exponential backoff retry, and circuit breaker.
 */
class XApiClient {
  private baseUrl: string;
  private bearerToken?: string;
  private readonly maxRetries = 3;
  private readonly baseDelayMs = 1_000;
  private readonly maxDelayMs = 30_000;

  constructor() {
    this.baseUrl = env.X_API_BASE_URL;
    this.bearerToken = env.X_API_BEARER_TOKEN;
  }

  private computeBackoffDelay(
    attempt: number,
    responseHeaders?: Headers,
  ): number {
    if (responseHeaders) {
      const retryAfter = responseHeaders.get("retry-after");
      if (retryAfter) {
        return parseInt(retryAfter, 10) * 1000;
      }
      const reset = responseHeaders.get("x-rate-limit-reset");
      if (reset) {
        const resetMs = parseInt(reset, 10) * 1000;
        const wait = resetMs - Date.now();
        if (wait > 0) {
          return wait + 1_000;
        }
      }
    }
    const jitter = Math.random() * 1_000;
    return Math.min(
      this.baseDelayMs * Math.pow(2, attempt) + jitter,
      this.maxDelayMs,
    );
  }

  /**
   * Fetches user data from X API by handle.
   * @param handle - X handle (without @ symbol)
   * @param opts - optional AbortSignal for cancellation (issue #090)
   * @returns X API user response
   * @throws {ServiceUnavailableError} if API is unavailable or token is missing
   */
  async fetchUserByHandle(handle: string, opts: { signal?: AbortSignal } = {}): Promise<XApiUserResponse> {
    if (!this.bearerToken) {
      throw new ServiceUnavailableError("X API bearer token not configured");
    }

    return xCircuitBreaker.call(async () => {
      let lastError: unknown;

      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        try {
          return await this.executeFetch(handle, attempt, opts.signal);
        } catch (error) {
          lastError = error;
          if (
            error instanceof NotFoundError ||
            error instanceof BadRequestError ||
            // Retrying a long 429 only burns more quota (issue #1932).
            error instanceof XRateLimitError
          ) {
            throw error;
          }
          if (attempt < this.maxRetries) {
            continue;
          }
          throw error;
        }
      }

      throw lastError;
    });
  }

  private async executeFetch(
    handle: string,
    attempt: number,
    parentSignal?: AbortSignal,
  ): Promise<XApiUserResponse> {
    const url = `${this.baseUrl}/users/by/username/${handle}?user.fields=public_metrics`;
    const timeoutMs = (config as unknown as { timeouts?: { xApiMs: number } })?.timeouts?.xApiMs ?? 10_000;

    let response: Response;
    try {
      response = await fetchWithTimeout(url, {
        headers: {
          Authorization: `Bearer ${this.bearerToken!}`,
          "Content-Type": "application/json",
        },
        timeoutMs,
        parentSignal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        logger.warn({ handle, timeoutMs }, "X API timeout");
        throw new ServiceUnavailableError("X API request timed out");
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        logger.debug({ handle }, "X API request aborted (client disconnect)");
        throw new ServiceUnavailableError("X API request cancelled");
      }
      logger.error({ error, handle }, "Failed to fetch X user data");
      throw new ServiceUnavailableError("Failed to connect to X API");
    }

    if (!response.ok) {
      if (response.status === 404) {
        throw new NotFoundError(`X user @${handle} not found`);
      }
      if (response.status === 429) {
        const resetAt = parseRateLimitReset(response.headers);

        if (attempt < this.maxRetries && shouldRetryInline(resetAt)) {
          recordXRateLimited("retried");
          const delay = this.computeBackoffDelay(attempt, response.headers);
          logger.warn(
            { delay, attempt: attempt + 1, maxRetries: this.maxRetries },
            "X API rate limited, retrying with backoff",
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          throw new ServiceUnavailableError("X API rate limit exceeded");
        }

        recordXRateLimited("surfaced");
        logger.warn({ handle, resetAt }, "X API rate limited, giving up until reset");
        throw new XRateLimitError("X API rate limit exceeded", resetAt);
      }
      if (response.status >= 500) {
        throw new ServiceUnavailableError("X API is currently unavailable");
      }
      throw new BadRequestError(`X API error: ${response.statusText}`);
    }

    const data = (await response.json()) as XApiUserResponse;
    return data;
  }
}

const xApiClient = new XApiClient();

/**
 * Normalizes X API response to internal metrics format.
 * Calculates engagement score based on followers and tweet activity.
 */
function normalizeXMetrics(
  handle: string,
  apiResponse: XApiUserResponse,
): XAccountMetrics {
  const { public_metrics } = apiResponse.data;

  // Calculate engagement as a simple ratio of tweet_count to followers
  // This is a basic metric - can be enhanced with more sophisticated algorithms
  const engagement =
    public_metrics.followers_count > 0
      ? public_metrics.tweet_count / public_metrics.followers_count
      : 0;

  return {
    handle,
    followers: public_metrics.followers_count,
    engagement: parseFloat(engagement.toFixed(4)),
    fetchedAt: new Date(),
  };
}

/**
 * Fetches X account metrics with graceful degradation.
 * Falls back to cached data if API is unavailable.
 */
export async function fetchXMetrics(
  handle: string,
  options: FetchXMetricsOptions & { signal?: AbortSignal } = {},
): Promise<XAccountMetrics> {
  const { useFallback = true, maxCacheAge = 24 * 60 * 60 * 1000, signal } = options;

  try {
    // Try to fetch fresh data from X API (signal propagates client disconnect, timeout via config)
    const apiResponse = await xApiClient.fetchUserByHandle(handle, { signal });
    const metrics = normalizeXMetrics(handle, apiResponse);

    // Cache the result in database
    await prisma.xAccount.upsert({
      where: { handle },
      update: {
        followers: metrics.followers,
        engagement: metrics.engagement,
        fetchedAt: metrics.fetchedAt,
      },
      create: {
        handle,
        followers: metrics.followers,
        engagement: metrics.engagement,
        fetchedAt: metrics.fetchedAt,
      },
    });

    logger.info(
      { handle, followers: metrics.followers },
      "Fetched fresh X metrics",
    );
    return metrics;
  } catch (error) {
    // If API is unavailable and fallback is enabled, try to use cached data
    if (error instanceof ServiceUnavailableError && useFallback) {
      logger.warn(
        { handle, error: (error as Error).message },
        "X API unavailable, attempting fallback",
      );

      const cached = await prisma.xAccount.findUnique({
        where: { handle },
      });

      if (cached) {
        const cacheAge = Date.now() - cached.fetchedAt.getTime();

        if (cacheAge <= maxCacheAge) {
          logger.info(
            { handle, cacheAge: Math.round(cacheAge / 1000 / 60) },
            "Using cached X metrics",
          );

          return {
            handle: cached.handle,
            followers: cached.followers,
            engagement: cached.engagement ?? undefined,
            fetchedAt: cached.fetchedAt,
          };
        }

        logger.warn(
          { handle, cacheAge },
          "Cached data too old, cannot use fallback",
        );
      } else {
        logger.warn({ handle }, "No cached data available for fallback");
      }
    }

    // Re-throw the error if no fallback or fallback failed
    throw error;
  }
}

/**
 * Gets cached X metrics from database without calling API.
 * Useful for displaying last-known data.
 */
export async function getCachedXMetrics(
  handle: string,
): Promise<XAccountMetrics | null> {
  const cached = await prisma.xAccount.findUnique({
    where: { handle },
  });

  if (!cached) {
    return null;
  }

  return {
    handle: cached.handle,
    followers: cached.followers,
    engagement: cached.engagement ?? undefined,
    fetchedAt: cached.fetchedAt,
  };
}

/**
 * Clears cached X metrics for a specific handle.
 * Useful for testing or when forcing a fresh fetch.
 */
export async function clearCachedXMetrics(handle: string): Promise<void> {
  await prisma.xAccount.deleteMany({
    where: { handle },
  });
  logger.info({ handle }, "Cleared cached X metrics");
}

/** The user revoked this app's access on X; the refresh token is permanently dead. */
export class XOAuthRevokedError extends Error {
  constructor(message = "X OAuth grant was revoked") {
    super(message);
    this.name = "XOAuthRevokedError";
  }
}

export interface XOAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * Exchanges a refresh token for a fresh access token.
 * @throws {XOAuthRevokedError} on `invalid_grant`, i.e. the user revoked access
 *   or the token expired — retrying can never succeed (issue #1933).
 * @throws {ServiceUnavailableError} on any transient failure worth retrying.
 */
export async function refreshXAccessToken(refreshToken: string): Promise<XOAuthTokens> {
  const { oauthClientId, oauthClientSecret } = config.twitter;
  if (!oauthClientId) {
    throw new ServiceUnavailableError("X OAuth client is not configured");
  }

  const credentials = oauthClientSecret
    ? { Authorization: `Basic ${Buffer.from(`${oauthClientId}:${oauthClientSecret}`).toString("base64")}` }
    : {};

  let response: Response;
  try {
    response = await fetchWithTimeout(`${env.X_API_BASE_URL}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...credentials },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: oauthClientId,
      }),
      timeoutMs: (config as unknown as { timeouts?: { xApiMs: number } })?.timeouts?.xApiMs ?? 10_000,
    });
  } catch (error) {
    logger.error({ error }, "Failed to reach X OAuth token endpoint");
    throw new ServiceUnavailableError("Failed to connect to X API");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (body.error === "invalid_grant") throw new XOAuthRevokedError();
    throw new ServiceUnavailableError(`X OAuth refresh failed: ${response.status}`);
  }

  const data = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in };
}

/**
 * Marks the handle's X account disconnected and tells its owner to reconnect.
 * Idempotent: an already-disconnected account is left alone, so a repeated
 * failure never notifies twice. Returns whether this call performed the change.
 */
export async function markXAccountDisconnected(handle: string, reason: string): Promise<boolean> {
  const updated = await prisma.xAccount.updateMany({
    where: { handle, status: "CONNECTED" },
    data: { status: "DISCONNECTED", disconnectedAt: new Date(), disconnectReason: reason },
  });
  if (updated.count === 0) return false;

  const owners = await prisma.user.findMany({ where: { xHandle: handle }, select: { id: true } });
  await Promise.all(
    owners.map((owner) =>
      createSystemNotification(owner.id, "x_reconnect_required", { handle, reason }),
    ),
  );

  logger.warn({ handle, reason }, "X account disconnected; user asked to reconnect");
  return true;
}

/** Clears the disconnected state once the user has re-authorised X. */
export async function markXAccountConnected(handle: string): Promise<void> {
  await prisma.xAccount.updateMany({
    where: { handle, status: "DISCONNECTED" },
    data: { status: "CONNECTED", disconnectedAt: null, disconnectReason: null },
  });
}

/**
 * Refreshes a user's X access token. A revoked grant disconnects the account
 * and returns null instead of throwing, so callers stop retrying it.
 */
export async function refreshXAccountToken(
  handle: string,
  refreshToken: string,
): Promise<XOAuthTokens | null> {
  try {
    return await refreshXAccessToken(refreshToken);
  } catch (error) {
    if (error instanceof XOAuthRevokedError) {
      await markXAccountDisconnected(handle, "invalid_grant");
      return null;
    }
    throw error;
  }
}
