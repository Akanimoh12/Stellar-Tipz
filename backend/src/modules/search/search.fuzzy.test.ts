import { describe, expect, it } from 'vitest';
import { isFuzzyCandidate } from './search.fuzzy.js';

describe('isFuzzyCandidate', () => {
  it('accepts queries long enough for trigram matching', () => {
    expect(isFuzzyCandidate('akanmoh')).toBe(true);
    expect(isFuzzyCandidate('  ada  ')).toBe(true);
  });

  it('rejects short queries where trigrams are noisy', () => {
    expect(isFuzzyCandidate('ab')).toBe(false);
    expect(isFuzzyCandidate('')).toBe(false);
  });
});
