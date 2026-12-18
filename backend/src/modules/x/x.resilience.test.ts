import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockNotify } = vi.hoisted(() => ({
  mockPrisma: {
    xAccount: { updateMany: vi.fn(), upsert: vi.fn(), findUnique: vi.fn() },
    user: { findMany: vi.fn() },
  },
  mockNotify: vi.fn(),
}));

vi.mock("../../db/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../notifications/notifications.service.js", () => ({
  createSystemNotification: mockNotify,
}));
vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    ...actual,
    env: { ...actual.env, X_API_BEARER_TOKEN: "app-token", X_API_BASE_URL: "https://api.x.test/2" },
  };
});

import { config } from "../../config/index.js";
import { xCircuitBreaker } from "./x.circuit-breaker.js";
import { XApiClient } from "./x.client.js";
import {
  XOAuthRevokedError,
  fetchXMetrics,
  markXAccountConnected,
  markXAccountDisconnected,
  refreshXAccessToken,
  refreshXAccountToken,
} from "./x.service.js";
import { XRateLimitError, parseRateLimitReset, shouldRetryInline } from "./x.rate-limit.js";

const mockFetch = vi.fn();
const originalFetch = globalThis.fetch;

const rateLimited = (headers: Record<string, string>) => ({
  ok: false,
  status: 429,
  statusText: "Too Many Requests",
  headers: new Headers(headers),
  json: async () => ({ title: "Too Many Requests", detail: "Rate limit exceeded", status: 429 }),
});

const inSeconds = (s: number) => String(Math.floor(Date.now() / 1000) + s);

describe("X rate limit handling (#1932)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    xCircuitBreaker.reset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    xCircuitBreaker.reset();
  });

  describe("parseRateLimitReset", () => {
    it("reads x-rate-limit-reset as epoch seconds", () => {
      const reset = parseRateLimitReset(new Headers({ "x-rate-limit-reset": "1800000000" }));
      expect(reset?.getTime()).toBe(1_800_000_000_000);
    });

    it("falls back to retry-after seconds", () => {
      const reset = parseRateLimitReset(new Headers({ "retry-after": "30" }), 1_000);
      expect(reset?.getTime()).toBe(31_000);
    });

    it("returns null without usable headers", () => {
      expect(parseRateLimitReset(undefined)).toBeNull();
      expect(parseRateLimitReset(new Headers())).toBeNull();
    });
  });

  describe("shouldRetryInline", () => {
    it("retries short waits and unknown resets but not long ones", () => {
      expect(shouldRetryInline(null, 0)).toBe(true);
      expect(shouldRetryInline(new Date(2_000), 0)).toBe(true);
      expect(shouldRetryInline(new Date(600_000), 0)).toBe(false);
    });
  });

  it("fetchXMetrics surfaces a long 429 once, without retrying, and exposes the reset", async () => {
    mockFetch.mockResolvedValue(rateLimited({ "x-rate-limit-reset": inSeconds(600) }));

    const error = await fetchXMetrics("johndoe", { useFallback: false }).catch((e) => e);

    expect(error).toBeInstanceOf(XRateLimitError);
    expect(error.resetAt.getTime()).toBeGreaterThan(Date.now() + 500_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("XApiClient surfaces a long 429 once, without retrying", async () => {
    mockFetch.mockResolvedValue(rateLimited({ "x-rate-limit-reset": inSeconds(600) }));
    const client = new XApiClient("https://api.x.test/2", "token");

    await expect(client.getUserByHandle("creator")).rejects.toBeInstanceOf(XRateLimitError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe("X revoked OAuth tokens (#1933)", () => {
  const oauth = config.twitter as { oauthClientId?: string; oauthClientSecret?: string };
  const original = { ...oauth };

  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    oauth.oauthClientId = "client-id";
    oauth.oauthClientSecret = "client-secret";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(oauth, original);
  });

  const tokenError = (status: number, error: string) => ({
    ok: false,
    status,
    json: async () => ({ error }),
  });

  describe("refreshXAccessToken", () => {
    it("returns fresh tokens", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: "a2", refresh_token: "r2", expires_in: 7200 }),
      });

      await expect(refreshXAccessToken("r1")).resolves.toEqual({
        accessToken: "a2",
        refreshToken: "r2",
        expiresIn: 7200,
      });
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.x.test/2/oauth2/token");
      expect(String(init.body)).toContain("grant_type=refresh_token");
    });

    it("throws XOAuthRevokedError on invalid_grant", async () => {
      mockFetch.mockResolvedValueOnce(tokenError(400, "invalid_grant"));

      await expect(refreshXAccessToken("r1")).rejects.toBeInstanceOf(XOAuthRevokedError);
    });

    it("treats other failures as transient, not revoked", async () => {
      mockFetch.mockResolvedValueOnce(tokenError(500, "server_error"));

      const error = await refreshXAccessToken("r1").catch((e) => e);

      expect(error).not.toBeInstanceOf(XOAuthRevokedError);
      expect(error.statusCode).toBe(503);
    });
  });

  describe("markXAccountDisconnected", () => {
    it("flags the account and notifies each owner to reconnect", async () => {
      mockPrisma.xAccount.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.user.findMany.mockResolvedValue([{ id: "u1" }]);

      await expect(markXAccountDisconnected("johndoe", "invalid_grant")).resolves.toBe(true);

      expect(mockPrisma.xAccount.updateMany).toHaveBeenCalledWith({
        where: { handle: "johndoe", status: "CONNECTED" },
        data: expect.objectContaining({ status: "DISCONNECTED", disconnectReason: "invalid_grant" }),
      });
      expect(mockNotify).toHaveBeenCalledWith("u1", "x_reconnect_required", {
        handle: "johndoe",
        reason: "invalid_grant",
      });
    });

    it("does not notify again for an already-disconnected account", async () => {
      mockPrisma.xAccount.updateMany.mockResolvedValue({ count: 0 });

      await expect(markXAccountDisconnected("johndoe", "invalid_grant")).resolves.toBe(false);

      expect(mockNotify).not.toHaveBeenCalled();
    });
  });

  describe("refreshXAccountToken", () => {
    it("disconnects the account and returns null once the grant is revoked", async () => {
      mockFetch.mockResolvedValueOnce(tokenError(400, "invalid_grant"));
      mockPrisma.xAccount.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.user.findMany.mockResolvedValue([{ id: "u1" }]);

      await expect(refreshXAccountToken("johndoe", "r1")).resolves.toBeNull();

      expect(mockNotify).toHaveBeenCalledTimes(1);
    });

    it("rethrows transient failures without disconnecting", async () => {
      mockFetch.mockResolvedValueOnce(tokenError(503, "temporarily_unavailable"));

      await expect(refreshXAccountToken("johndoe", "r1")).rejects.toThrow();

      expect(mockPrisma.xAccount.updateMany).not.toHaveBeenCalled();
    });
  });

  it("markXAccountConnected clears the disconnected state", async () => {
    await markXAccountConnected("johndoe");

    expect(mockPrisma.xAccount.updateMany).toHaveBeenCalledWith({
      where: { handle: "johndoe", status: "DISCONNECTED" },
      data: { status: "CONNECTED", disconnectedAt: null, disconnectReason: null },
    });
  });
});
