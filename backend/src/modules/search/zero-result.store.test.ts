import { describe, expect, it } from 'vitest';
import { normalizeQuery } from './zero-result.store.js';

describe('normalizeQuery', () => {
  it('lowercases, trims and collapses whitespace', () => {
    expect(normalizeQuery('  Ada   LOVELACE  ')).toBe('ada lovelace');
  });

  it('removes email addresses and Stellar account IDs', () => {
    const address = `G${'A'.repeat(55)}`;
    expect(normalizeQuery(`ada@example.com ${address} fans`)).toBe('fans');
  });

  it('rejects queries with nothing meaningful left', () => {
    expect(normalizeQuery('a')).toBeNull();
    expect(normalizeQuery('  ')).toBeNull();
  });

  it('caps the stored value length', () => {
    expect(normalizeQuery('x'.repeat(200))).toHaveLength(100);
  });
});
