/** A match range within one field of a search result. */
export interface SearchHighlight {
  field: 'username' | 'displayName';
  start: number;
  end: number;
}

/** A single creator search result. */
export interface SearchCreator {
  id: string;
  username: string | null;
  displayName: string | null;
  stellarAddress: string;
  imageUrl: string | null;
  bio: string | null;
  /** Present only when the request opts in with ?highlight=true. */
  highlights?: SearchHighlight[];
}

/** Paginated creator search response. */
export interface SearchCreatorsResponse {
  data: SearchCreator[];
  pagination: {
    limit: number;
    offset: number;
    total: number;
    hasMore: boolean;
  };
}
