import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_LENGTH } from "@/helpers/validation";
import {
  MAX_PRESET_TIP_AMOUNT,
  buildShareableTipUrl,
  parseTipLinkParams,
  sanitizeTipAmountParam,
  sanitizeTipMessageParam,
} from "../tipLink";

describe("tipLink utilities", () => {
  describe("sanitizeTipAmountParam", () => {
    it("accepts valid positive integer and decimal XLM amounts", () => {
      expect(sanitizeTipAmountParam("5")).toBe("5");
      expect(sanitizeTipAmountParam("12.5")).toBe("12.5");
      expect(sanitizeTipAmountParam("0.0000001")).toBe("0.0000001");
      expect(sanitizeTipAmountParam("005.25")).toBe("5.25");
      expect(sanitizeTipAmountParam(25)).toBe("25");
      expect(sanitizeTipAmountParam(" 10 ")).toBe("10");
    });

    it("rejects non-positive, malformed, over-precision, or excessive amounts", () => {
      expect(sanitizeTipAmountParam("")).toBeUndefined();
      expect(sanitizeTipAmountParam("0")).toBeUndefined();
      expect(sanitizeTipAmountParam("-5")).toBeUndefined();
      expect(sanitizeTipAmountParam("abc")).toBeUndefined();
      expect(sanitizeTipAmountParam("1e5")).toBeUndefined();
      expect(sanitizeTipAmountParam("NaN")).toBeUndefined();
      expect(sanitizeTipAmountParam("Infinity")).toBeUndefined();
      expect(sanitizeTipAmountParam("1.12345678")).toBeUndefined();
      expect(
        sanitizeTipAmountParam(String(MAX_PRESET_TIP_AMOUNT + 1)),
      ).toBeUndefined();
      expect(sanitizeTipAmountParam(null)).toBeUndefined();
      expect(sanitizeTipAmountParam(undefined)).toBeUndefined();
    });
  });

  describe("sanitizeTipMessageParam", () => {
    it("trims whitespace and strips unsafe ASCII control characters", () => {
      expect(sanitizeTipMessageParam("  Thanks for the stream!  ")).toBe(
        "Thanks for the stream!",
      );
      expect(sanitizeTipMessageParam("Hello\u0000\u0007World")).toBe(
        "HelloWorld",
      );
    });

    it("truncates messages exceeding MAX_MESSAGE_LENGTH", () => {
      const longMessage = "a".repeat(MAX_MESSAGE_LENGTH + 50);
      const sanitized = sanitizeTipMessageParam(longMessage);
      expect(sanitized).toHaveLength(MAX_MESSAGE_LENGTH);
    });

    it("returns undefined for blank or empty messages", () => {
      expect(sanitizeTipMessageParam("")).toBeUndefined();
      expect(sanitizeTipMessageParam("   ")).toBeUndefined();
      expect(sanitizeTipMessageParam(null)).toBeUndefined();
    });
  });

  describe("parseTipLinkParams", () => {
    it("parses valid amount and message from a query string", () => {
      expect(
        parseTipLinkParams("?amount=25&message=Coffee%20on%20me!"),
      ).toEqual({
        amount: "25",
        message: "Coffee on me!",
      });
    });

    it("omits invalid amount while keeping valid message", () => {
      expect(parseTipLinkParams("?amount=-10&message=Keep%20going")).toEqual({
        message: "Keep going",
      });
    });

    it("returns an empty object when no valid parameters are present", () => {
      expect(parseTipLinkParams("")).toEqual({});
      expect(parseTipLinkParams("?amount=abc&message=   ")).toEqual({});
    });
  });

  describe("buildShareableTipUrl", () => {
    it("builds a clean base URL when no preset options are supplied", () => {
      expect(
        buildShareableTipUrl("@alice", { origin: "https://tipz.stellar.org/" }),
      ).toBe("https://tipz.stellar.org/@alice");
    });

    it("appends sanitized amount and message query parameters", () => {
      const url = buildShareableTipUrl("alice", {
        amount: "15.5",
        message: "Love your work!",
        origin: "https://tipz.stellar.org",
      });
      expect(url).toBe(
        "https://tipz.stellar.org/@alice?amount=15.5&message=Love+your+work%21",
      );

      // Round-trip through parseTipLinkParams
      const parsed = parseTipLinkParams(new URL(url).search);
      expect(parsed).toEqual({ amount: "15.5", message: "Love your work!" });
    });

    it("omits invalid preset amounts from generated URLs", () => {
      const url = buildShareableTipUrl("alice", {
        amount: "-99",
        message: "Hello",
        origin: "https://tipz.stellar.org",
      });
      expect(url).toBe("https://tipz.stellar.org/@alice?message=Hello");
    });
  });
});
