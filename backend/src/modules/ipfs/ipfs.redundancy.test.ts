import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const { mockFindMany } = vi.hoisted(() => ({ mockFindMany: vi.fn() }));

vi.mock("../../db/prisma.js", () => ({
  prisma: { user: { findMany: mockFindMany } },
}));

import { config } from "../../config/index.js";
import { pinImageToIpfs, resolveRetrievableUrl, verifyAllPins } from "./ipfs.service.js";
import { KuboPinProvider } from "./ipfs.providers.js";

const CID = "QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco";
const PRIMARY = "http://primary.test:5001";
const SECONDARY = "http://secondary.test:5001";
const SECONDARY_GATEWAY = "https://secondary-gateway.test/ipfs/";

const ipfs = config.ipfs as {
  apiUrl?: string;
  secondaryApiUrl?: string;
  secondaryApiToken?: string;
  secondaryGatewayUrl?: string;
};
const original = { ...ipfs };
const originalFetch = globalThis.fetch;

async function makeFile() {
  const buffer = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .png()
    .toBuffer();
  return { mimetype: "image/png", size: buffer.length, buffer };
}

function ok(body: unknown = {}) {
  return { ok: true, status: 200, statusText: "OK", json: async () => body, text: async () => "" };
}

function failure(status = 500) {
  return { ok: false, status, statusText: "Error", json: async () => ({}), text: async () => "err" };
}

/** Lets the fire-and-forget secondary pin settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("IPFS provider redundancy (#1934)", () => {
  beforeEach(() => {
    ipfs.apiUrl = PRIMARY;
    ipfs.secondaryApiUrl = SECONDARY;
    ipfs.secondaryApiToken = "secret";
    ipfs.secondaryGatewayUrl = SECONDARY_GATEWAY;
    mockFindMany.mockReset();
  });

  afterEach(() => {
    Object.assign(ipfs, original);
    globalThis.fetch = originalFetch;
  });

  describe("pinImageToIpfs", () => {
    it("pins to the primary and then to the secondary with its token", async () => {
      const fetchMock = vi.fn().mockResolvedValue(ok({ Hash: CID }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const result = await pinImageToIpfs(await makeFile());
      await flush();

      expect(result.cid).toBe(CID);
      const calls = fetchMock.mock.calls as [string, RequestInit][];
      expect(calls.map(([url]) => url)).toEqual([
        `${PRIMARY}/api/v0/add?pin=true`,
        `${SECONDARY}/api/v0/add?pin=true`,
      ]);
      expect(calls[1][1].headers).toMatchObject({ Authorization: "Bearer secret" });
    });

    it("does not wait for or fail on a slow or broken secondary", async () => {
      const fetchMock = vi.fn((url: string) =>
        url.startsWith(SECONDARY) ? Promise.reject(new Error("secondary down")) : Promise.resolve(ok({ Hash: CID })),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await expect(pinImageToIpfs(await makeFile())).resolves.toMatchObject({ cid: CID });
      await flush();
    });

    it("only pins to the primary when no secondary is configured", async () => {
      ipfs.secondaryApiUrl = undefined;
      const fetchMock = vi.fn().mockResolvedValue(ok({ Hash: CID }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await pinImageToIpfs(await makeFile());
      await flush();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("resolveRetrievableUrl", () => {
    it("returns the primary gateway URL while it serves the content", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(ok()) as unknown as typeof fetch;

      await expect(resolveRetrievableUrl(CID)).resolves.toBe(`${config.ipfs.gatewayUrl}${CID}`);
    });

    it("falls back to the secondary gateway when the primary is down", async () => {
      globalThis.fetch = vi.fn((url: string) =>
        url.startsWith(SECONDARY_GATEWAY) ? Promise.resolve(ok()) : Promise.reject(new Error("primary down")),
      ) as unknown as typeof fetch;

      await expect(resolveRetrievableUrl(CID)).resolves.toBe(`${SECONDARY_GATEWAY}${CID}`);
    });

    it("skips probing entirely without a secondary gateway", async () => {
      ipfs.secondaryGatewayUrl = undefined;
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await resolveRetrievableUrl(CID);

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("verifyAllPins", () => {
    const provider = (name: "primary" | "secondary", pinned: boolean, repairs = true) => {
      const p = new KuboPinProvider(name, `http://${name}.test`);
      vi.spyOn(p, "isPinned").mockResolvedValue(pinned);
      const pinByCid = vi
        .spyOn(p, "pinByCid")
        .mockImplementation(() => (repairs ? Promise.resolve() : Promise.reject(new Error("nope"))));
      return { p, pinByCid };
    };

    it("checks both providers and counts fully pinned CIDs as verified", async () => {
      mockFindMany.mockResolvedValue([{ avatarCid: CID }]);
      const primary = provider("primary", true);
      const secondary = provider("secondary", true);

      const result = await verifyAllPins([primary.p, secondary.p]);

      expect(result).toEqual({ verified: 1, failed: 0 });
      expect(primary.p.isPinned).toHaveBeenCalledWith(CID);
      expect(secondary.p.isPinned).toHaveBeenCalledWith(CID);
      expect(secondary.pinByCid).not.toHaveBeenCalled();
    });

    it("re-pins on the provider that lost the content", async () => {
      mockFindMany.mockResolvedValue([{ avatarCid: CID }]);
      const primary = provider("primary", true);
      const secondary = provider("secondary", false);

      const result = await verifyAllPins([primary.p, secondary.p]);

      expect(secondary.pinByCid).toHaveBeenCalledWith(CID);
      expect(primary.pinByCid).not.toHaveBeenCalled();
      expect(result).toEqual({ verified: 1, failed: 0 });
    });

    it("counts a CID as failed when the repair does not succeed", async () => {
      mockFindMany.mockResolvedValue([{ avatarCid: CID }]);
      const primary = provider("primary", true);
      const secondary = provider("secondary", false, false);

      const result = await verifyAllPins([primary.p, secondary.p]);

      expect(result).toEqual({ verified: 0, failed: 1 });
    });

    it("is a no-op without any configured provider", async () => {
      await expect(verifyAllPins([])).resolves.toEqual({ verified: 0, failed: 0 });
      expect(mockFindMany).not.toHaveBeenCalled();
    });
  });

  describe("KuboPinProvider.isPinned", () => {
    it("treats a non-2xx pin/ls answer as not pinned", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(failure(500)) as unknown as typeof fetch;

      await expect(new KuboPinProvider("primary", PRIMARY).isPinned(CID)).resolves.toBe(false);
    });
  });
});
