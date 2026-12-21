import { describe, expect, it } from "vitest";
import { API_KEY_SCOPES, createApiKeySchema } from "./apiKeys.schema.js";

describe("createApiKeySchema scopes", () => {
  it("accepts each allowed scope", () => {
    const parsed = createApiKeySchema.parse({ scopes: [...API_KEY_SCOPES] });
    expect(parsed.scopes).toEqual(["tips:read", "webhooks:manage", "analytics:read"]);
  });

  it("accepts a subset of the allowed scopes", () => {
    const parsed = createApiKeySchema.parse({ scopes: ["analytics:read"] });
    expect(parsed.scopes).toEqual(["analytics:read"]);
  });

  it("rejects a scope that is not in the allowlist", () => {
    expect(() => createApiKeySchema.parse({ scopes: ["admin:all"] })).toThrow();
  });

  it("rejects a near-miss scope name", () => {
    expect(() => createApiKeySchema.parse({ scopes: ["read:tips"] })).toThrow();
  });

  it("rejects a request that mixes an allowed and an unknown scope", () => {
    expect(() =>
      createApiKeySchema.parse({ scopes: ["tips:read", "webhooks:delete"] }),
    ).toThrow();
  });

  it("rejects an empty scope list", () => {
    expect(() => createApiKeySchema.parse({ scopes: [] })).toThrow();
  });
});
