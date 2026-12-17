import { describe, expect, it } from 'vitest';
import { findRanges, serializeCreator } from './search.serializer.js';

const row = {
  id: 'user-1',
  username: 'Alamoh',
  displayName: 'Ada Alamoh',
  stellarAddress: 'GA1',
  imageUrl: null,
  bio: null,
};

describe('findRanges', () => {
  it('finds case-insensitive prefix and substring matches', () => {
    expect(findRanges('Alamoh', 'ala')).toEqual([{ start: 0, end: 3 }]);
    expect(findRanges('Ada Alamoh', 'ala')).toEqual([{ start: 4, end: 7 }]);
  });

  it('returns every occurrence and no ranges for an empty query', () => {
    expect(findRanges('al al', 'al')).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 5 },
    ]);
    expect(findRanges('alice', '')).toEqual([]);
  });
});

describe('serializeCreator', () => {
  it('omits highlights unless the caller opts in', () => {
    expect(serializeCreator(row, 'ala', false)).not.toHaveProperty('highlights');
  });

  it('includes field-scoped highlight ranges when opted in', () => {
    const result = serializeCreator(row, 'ala', true);
    expect(result.highlights).toEqual([
      { field: 'username', start: 0, end: 3 },
      { field: 'displayName', start: 4, end: 7 },
    ]);
  });
});
