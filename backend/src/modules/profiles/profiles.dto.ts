/**
 * Profile response DTOs. These define the shape of data returned by the API,
 * ensuring private fields are never leaked.
 */

/** A public social link on a creator profile (issue #1897). */
export interface ProfileLinkDto {
  type: string;
  url: string;
}

/** Public profile response — safe for any consumer. */
export interface ProfileResponseDto {
  id: string;
  stellarAddress: string;
  username: string | null;
  displayName: string | null;
  bio: string | null;
  imageUrl: string | null;
  avatarCid: string | null;
  creditScore: number | null;
  creditTier: string | null;
  xHandle: string | null;
  /** Validated https-only social links (max 5). */
  links: ProfileLinkDto[];
  createdAt: string;
  updatedAt: string;
  tipsCount: number;
  totalReceived: string;
}

/** Response returned when a profile is requested by a recently released username. */
export interface UsernameRedirectDto {
  redirected: true;
  fromUsername: string;
  toUsername: string;
  redirectTo: ProfileResponseDto;
  changedAt: string;
}

/** Paginated list of profiles. */
export interface PaginatedProfilesDto {
  profiles: ProfileResponseDto[];
  total: number;
  page: number;
  limit: number;
}
