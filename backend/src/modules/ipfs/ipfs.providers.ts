import { config } from "../../config/index.js";
import { BadGatewayError } from "../../common/errors/AppError.js";
import { recordPaidServiceCall } from "../../common/observability/costMetrics.js";
import { tracedFetchWithTimeout } from "../../common/utils/tracedFetchWithTimeout.js";

/** Content handed to a provider for pinning. */
export interface IpfsPinInput {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

/**
 * A pinning backend. Providers are interchangeable so content can be pinned to
 * a primary and a secondary service and survive the loss of either (issue #1934).
 */
export interface IpfsPinProvider {
  readonly name: "primary" | "secondary";
  /** Gateway that serves content pinned on this provider, when it has its own. */
  readonly gatewayUrl?: string;
  /** Uploads and pins the bytes, resolving to the CID the provider computed. */
  pin(input: IpfsPinInput, opts?: { signal?: AbortSignal }): Promise<string>;
  /** Asks the provider to fetch and pin an already-published CID. */
  pinByCid(cid: string, opts?: { signal?: AbortSignal }): Promise<void>;
  /** Whether the CID is currently pinned on this provider. */
  isPinned(cid: string, opts?: { signal?: AbortSignal }): Promise<boolean>;
}

/** Non-2xx response from a pinning provider. */
export class IpfsProviderHttpError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly statusText: string,
  ) {
    super(`IPFS ${provider} provider responded ${status} ${statusText}`);
    this.name = "IpfsProviderHttpError";
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;

function timeoutMs(): number {
  return (config as unknown as { timeouts?: { ipfsMs: number } })?.timeouts?.ipfsMs ?? DEFAULT_TIMEOUT_MS;
}

/** Provider backed by a Kubo-compatible HTTP API (`/api/v0/*`). */
export class KuboPinProvider implements IpfsPinProvider {
  constructor(
    readonly name: "primary" | "secondary",
    private readonly apiUrl: string,
    private readonly token?: string,
    readonly gatewayUrl?: string,
  ) {}

  private endpoint(path: string): string {
    return `${this.apiUrl.replace(/\/+$/, "")}/api/v0/${path}`;
  }

  private authHeaders(): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  private async call(path: string, init: { body?: globalThis.FormData; signal?: AbortSignal; operation: string }) {
    const response = await tracedFetchWithTimeout(this.endpoint(path), {
      method: "POST",
      body: init.body,
      headers: this.authHeaders(),
      timeoutMs: timeoutMs(),
      parentSignal: init.signal,
      operationName: `ipfs.${this.name}.${init.operation}`,
      serviceName: "ipfs",
    });
    recordPaidServiceCall("ipfs", response.ok);
    return response;
  }

  async pin(input: IpfsPinInput, opts: { signal?: AbortSignal } = {}): Promise<string> {
    const formData = new globalThis.FormData();
    formData.append("file", new globalThis.Blob([input.buffer], { type: input.mimeType }), input.filename);

    const response = await this.call("add?pin=true", { body: formData, signal: opts.signal, operation: "pin" });
    if (!response.ok) {
      await response.text().catch(() => undefined);
      throw new IpfsProviderHttpError(this.name, response.status, response.statusText);
    }

    const data = (await response.json()) as { Hash?: string; cid?: string };
    const cid = data.Hash || data.cid;
    if (!cid) throw new BadGatewayError("IPFS response missing CID identifier");
    return cid;
  }

  async pinByCid(cid: string, opts: { signal?: AbortSignal } = {}): Promise<void> {
    const response = await this.call(`pin/add?arg=${encodeURIComponent(cid)}`, {
      signal: opts.signal,
      operation: "pin-by-cid",
    });
    if (!response.ok) {
      await response.text().catch(() => undefined);
      throw new IpfsProviderHttpError(this.name, response.status, response.statusText);
    }
  }

  async isPinned(cid: string, opts: { signal?: AbortSignal } = {}): Promise<boolean> {
    const response = await this.call(`pin/ls?arg=${encodeURIComponent(cid)}&type=all`, {
      signal: opts.signal,
      operation: "verify",
    });
    // Kubo answers 500 with "is not pinned" when the CID is absent.
    return response.ok;
  }
}

/** Primary provider, resolved lazily so config changes (and tests) take effect. */
export function getPrimaryProvider(): IpfsPinProvider | undefined {
  const apiUrl = config.ipfs.apiUrl?.trim();
  return apiUrl ? new KuboPinProvider("primary", apiUrl, undefined, config.ipfs.gatewayUrl) : undefined;
}

/** Secondary provider used for redundancy; absent unless explicitly configured. */
export function getSecondaryProvider(): IpfsPinProvider | undefined {
  const apiUrl = config.ipfs.secondaryApiUrl?.trim();
  return apiUrl
    ? new KuboPinProvider("secondary", apiUrl, config.ipfs.secondaryApiToken, config.ipfs.secondaryGatewayUrl)
    : undefined;
}

/** Every configured provider, primary first. */
export function getPinProviders(): IpfsPinProvider[] {
  return [getPrimaryProvider(), getSecondaryProvider()].filter((p): p is IpfsPinProvider => p !== undefined);
}
