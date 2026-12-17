import { MAX_MESSAGE_LENGTH } from "@/helpers/validation";

/** Minimum preset tip amount in XLM (1 stroop = 0.0000001 XLM). */
export const MIN_PRESET_TIP_AMOUNT = 0.0000001;

/** Upper bound for URL-prefilled tip amounts in XLM to guard against absurd links. */
export const MAX_PRESET_TIP_AMOUNT = 1_000_000;

/** Strict positive decimal with up to 7 fractional digits (Stellar stroop precision). */
const POSITIVE_DECIMAL_RE = /^\d+(?:\.\d{1,7})?$/;

/** Strip ASCII control characters except horizontal tab and newline. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export interface TipLinkPreset {
  amount?: string;
  message?: string;
}

export interface ShareableTipLinkOptions {
  amount?: string | number | null;
  message?: string | null;
  origin?: string;
}

/**
 * Validate and normalize an `amount` query parameter.
 * Returns a clean decimal string or `undefined` when invalid/out of range.
 */
export function sanitizeTipAmountParam(
  raw: string | number | null | undefined,
): string | undefined {
  if (raw === null || raw === undefined) return undefined;

  const trimmed = String(raw).trim();
  if (!trimmed || !POSITIVE_DECIMAL_RE.test(trimmed)) return undefined;

  const numeric = Number(trimmed);
  if (
    !Number.isFinite(numeric) ||
    numeric < MIN_PRESET_TIP_AMOUNT ||
    numeric > MAX_PRESET_TIP_AMOUNT
  ) {
    return undefined;
  }

  // Normalize redundant leading zeros on the integer part (e.g. "005.50" -> "5.50", "0.5" -> "0.5").
  const [intPart, fracPart] = trimmed.split(".");
  const normalizedInt = intPart.replace(/^0+(?=\d)/, "");
  return fracPart !== undefined ? `${normalizedInt}.${fracPart}` : normalizedInt;
}

/**
 * Validate and sanitize a `message` query parameter.
 * Strips unsafe control characters, trims whitespace, and enforces `MAX_MESSAGE_LENGTH`.
 */
export function sanitizeTipMessageParam(
  raw: string | null | undefined,
): string | undefined {
  if (raw === null || raw === undefined) return undefined;

  const cleaned = raw.replace(UNSAFE_CONTROL_CHARS_RE, "").trim();
  if (!cleaned) return undefined;

  return cleaned.slice(0, MAX_MESSAGE_LENGTH);
}

/**
 * Parse `?amount=...&message=...` from a location search string or `URLSearchParams`.
 * Invalid or unsafe values are omitted so the form falls back cleanly to defaults.
 */
export function parseTipLinkParams(
  search: string | URLSearchParams,
): TipLinkPreset {
  const params =
    typeof search === "string" ? new URLSearchParams(search) : search;

  const amount = sanitizeTipAmountParam(params.get("amount"));
  const message = sanitizeTipMessageParam(params.get("message"));

  const preset: TipLinkPreset = {};
  if (amount !== undefined) preset.amount = amount;
  if (message !== undefined) preset.message = message;
  return preset;
}

/**
 * Build a shareable tip URL (`/@<username>?amount=...&message=...`).
 * Only valid, sanitized `amount` and `message` values are appended as query parameters.
 */
export function buildShareableTipUrl(
  username: string,
  options: ShareableTipLinkOptions = {},
): string {
  const cleanUsername = username.trim().replace(/^@+/, "");
  const fallbackOrigin =
    typeof window !== "undefined" ? window.location.origin : "";
  const origin = (options.origin ?? fallbackOrigin).replace(/\/+$/, "");

  const basePath = `${origin}/@${encodeURIComponent(cleanUsername)}`;
  const params = new URLSearchParams();

  const amount = sanitizeTipAmountParam(options.amount);
  if (amount !== undefined) {
    params.set("amount", amount);
  }

  const message = sanitizeTipMessageParam(options.message);
  if (message !== undefined) {
    params.set("message", message);
  }

  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}
