import type { SearchCreator, SearchHighlight } from './search.types.js';

interface CreatorRow {
  id: string;
  username: string | null;
  displayName: string | null;
  stellarAddress: string;
  imageUrl: string | null;
  bio: string | null;
}

/** Finds every case-insensitive occurrence of `needle` in `haystack`. */
export function findRanges(haystack: string, needle: string): SearchHighlight[] {
  if (!needle) return [];

  const source = haystack.toLocaleLowerCase();
  const target = needle.toLocaleLowerCase();
  const ranges: SearchHighlight[] = [];
  let from = 0;

  while (from <= source.length - target.length) {
    const start = source.indexOf(target, from);
    if (start === -1) break;
    ranges.push({ start, end: start + target.length });
    from = start + target.length;
  }

  return ranges;
}

/**
 * Serializes a creator row for the search response. When `highlight` is true
 * it adds match ranges for the username and display name so clients can bold
 * the matching part without reimplementing the matching rules.
 */
export function serializeCreator(
  row: CreatorRow,
  query: string,
  highlight: boolean,
): SearchCreator {
  const base: SearchCreator = {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    stellarAddress: row.stellarAddress,
    imageUrl: row.imageUrl,
    bio: row.bio,
  };

  if (!highlight) return base;

  const highlights: SearchHighlight[] = [];
  if (row.username) {
    highlights.push(
      ...findRanges(row.username, query).map((range) => ({
        ...range,
        field: 'username' as const,
      })),
    );
  }
  if (row.displayName) {
    highlights.push(
      ...findRanges(row.displayName, query).map((range) => ({
        ...range,
        field: 'displayName' as const,
      })),
    );
  }

  return { ...base, highlights };
}
