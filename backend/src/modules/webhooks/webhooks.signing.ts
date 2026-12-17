import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'X-Tipz-Signature';
export const TIMESTAMP_HEADER = 'X-Tipz-Timestamp';
export const EVENT_HEADER = 'X-Tipz-Event';
export const DELIVERY_HEADER = 'X-Tipz-Delivery';

/** HMAC-SHA256 over `${timestamp}.${body}`, hex encoded, prefixed with `sha256=`. */
export function signPayload(secret: string, timestamp: number, body: string): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `sha256=${mac}`;
}

export function verifySignature(
  secret: string,
  timestamp: number,
  body: string,
  signature: string,
): boolean {
  const expected = Buffer.from(signPayload(secret, timestamp, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
