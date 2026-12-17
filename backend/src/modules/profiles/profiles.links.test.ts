import { describe, expect, it } from 'vitest';
import {
  MAX_PROFILE_LINKS,
  profileLinksSchema,
  updateProfileSchema,
} from './profiles.schema.js';
import { serializeProfile } from './profiles.serializer.js';

describe('creator profile links validation (issue #1897)', () => {
  it('accepts up to five https links with a type', () => {
    const links = Array.from({ length: MAX_PROFILE_LINKS }, (_, i) => ({
      type: `site_${i}`,
      url: `https://example.com/${i}`,
    }));

    expect(profileLinksSchema.safeParse(links).success).toBe(true);
    expect(updateProfileSchema.safeParse({ links }).success).toBe(true);
  });

  it('rejects more than five links', () => {
    const links = Array.from({ length: MAX_PROFILE_LINKS + 1 }, (_, i) => ({
      type: 'site',
      url: `https://example.com/${i}`,
    }));

    expect(profileLinksSchema.safeParse(links).success).toBe(false);
    expect(updateProfileSchema.safeParse({ links }).success).toBe(false);
  });

  it('only allows https URLs', () => {
    expect(
      profileLinksSchema.safeParse([{ type: 'site', url: 'http://example.com' }]).success,
    ).toBe(false);
  });

  it('rejects javascript: URLs', () => {
    expect(
      profileLinksSchema.safeParse([{ type: 'site', url: 'javascript:alert(1)' }]).success,
    ).toBe(false);
  });

  it('rejects malformed or unknown extra fields', () => {
    expect(
      profileLinksSchema.safeParse([{ type: 'site', url: 'not-a-url' }]).success,
    ).toBe(false);
    expect(
      profileLinksSchema.safeParse([
        { type: 'site', url: 'https://example.com', onclick: 'alert(1)' },
      ]).success,
    ).toBe(false);
  });

  it('serializes only validated https links on the public profile', () => {
    const row = {
      id: 'user-123',
      stellarAddress: 'GABCDEF123456789012345678901234567890123456789012345678901234',
      username: 'testuser',
      displayName: 'Test User',
      bio: null,
      imageUrl: null,
      avatarCid: null,
      xHandle: null,
      creditScore: null,
      links: [
        { type: 'website', url: 'https://example.com' },
        { type: 'bad', url: 'javascript:alert(1)' },
        { type: 'github', url: 'http://github.com/user' },
      ],
      createdAt: new Date('2026-01-15T10:30:00.000Z'),
      updatedAt: new Date('2026-01-15T10:30:00.000Z'),
    };

    const dto = serializeProfile(row, { tipsCount: 0, totalReceived: '0' });
    expect(dto.links).toEqual([{ type: 'website', url: 'https://example.com' }]);
  });
});
