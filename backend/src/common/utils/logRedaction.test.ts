import { describe, expect, it } from 'vitest';
import {
  redactStellarAddressesDeep,
  truncateStellarAddressesInText,
} from './logRedaction.js';

// Fake 56-character public key, shaped like a Stellar account address. Not a real account.
const ADDRESS = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const TRUNCATED = 'GABC...TUVW';

describe('truncateStellarAddressesInText', () => {
  it('truncates a full address to first and last four characters', () => {
    expect(truncateStellarAddressesInText(ADDRESS)).toBe(TRUNCATED);
  });

  it('truncates an address embedded in a sentence', () => {
    expect(truncateStellarAddressesInText(`tip sent to ${ADDRESS} confirmed`)).toBe(
      `tip sent to ${TRUNCATED} confirmed`,
    );
  });

  it('leaves text without an address unchanged', () => {
    expect(truncateStellarAddressesInText('no address here')).toBe('no address here');
  });

  it('does not match a string that is not a 56-character G-address', () => {
    const tooShort = ADDRESS.slice(0, 55);
    const wrongPrefix = `S${ADDRESS.slice(1)}`;
    expect(truncateStellarAddressesInText(tooShort)).toBe(tooShort);
    expect(truncateStellarAddressesInText(wrongPrefix)).toBe(wrongPrefix);
  });
});

describe('redactStellarAddressesDeep', () => {
  it('truncates addresses in nested objects and arrays', () => {
    const input = {
      publicKey: ADDRESS,
      nested: { recipient: ADDRESS, amount: 10 },
      list: [ADDRESS, 'plain'],
    };

    expect(redactStellarAddressesDeep(input)).toEqual({
      publicKey: TRUNCATED,
      nested: { recipient: TRUNCATED, amount: 10 },
      list: [TRUNCATED, 'plain'],
    });
  });

  it('does not mutate the input object', () => {
    const input = { publicKey: ADDRESS };
    redactStellarAddressesDeep(input);
    expect(input.publicKey).toBe(ADDRESS);
  });

  it('keeps non-string primitives and null values', () => {
    expect(redactStellarAddressesDeep({ count: 3, ok: true, missing: null })).toEqual({
      count: 3,
      ok: true,
      missing: null,
    });
  });

  it('returns Error instances unchanged so their stack is preserved', () => {
    const error = new Error(`failed for ${ADDRESS}`);
    expect(redactStellarAddressesDeep(error)).toBe(error);
  });

  it('handles cyclic references without recursing forever', () => {
    const node: Record<string, unknown> = { publicKey: ADDRESS };
    node.self = node;

    const result = redactStellarAddressesDeep(node) as Record<string, unknown>;

    expect(result.publicKey).toBe(TRUNCATED);
    expect(result.self).toBe(node);
  });
});
