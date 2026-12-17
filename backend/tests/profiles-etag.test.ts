import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/prisma.js', () => ({
  prisma: { user: { findUnique: vi.fn() } },
}));

import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { computeWeakEtag, ifNoneMatchHits } from '../src/common/utils/etag.js';

const app = createApp();
const user = (updatedAt: string) => ({
  id: 'u1', stellarAddress: 'GU1', username: 'alice', displayName: null, bio: null,
  imageUrl: null, avatarCid: null, xHandle: null,
  createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date(updatedAt),
});

describe('profile ETag support (#1896)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user('2026-02-01T00:00:00Z') as never);
  });

  it('returns a weak ETag on profile responses', async () => {
    const res = await request(app).get('/api/v1/profiles/u1');
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(computeWeakEtag('u1', '2026-02-01T00:00:00.000Z'));
    expect(res.headers.etag).toMatch(/^W\//);
  });

  it.each(['/api/v1/profiles/u1', '/api/v1/profiles/username/alice', '/api/v1/profiles/address/GU1'])(
    'returns 304 for an unchanged profile at %s',
    async (path) => {
      const first = await request(app).get(path);
      const second = await request(app).get(path).set('If-None-Match', first.headers.etag);
      expect(second.status).toBe(304);
      expect(second.text).toBe('');
    },
  );

  it('returns 200 with a new ETag once the profile changes', async () => {
    const first = await request(app).get('/api/v1/profiles/u1');
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user('2026-03-01T00:00:00Z') as never);
    const second = await request(app).get('/api/v1/profiles/u1').set('If-None-Match', first.headers.etag);
    expect(second.status).toBe(200);
    expect(second.headers.etag).not.toBe(first.headers.etag);
  });

  it('changes when the representation version changes', () => {
    expect(computeWeakEtag('u1', '2026-01-01', '1')).not.toBe(computeWeakEtag('u1', '2026-01-01', '2'));
  });

  it('matches lists, strong forms and wildcards', () => {
    const tag = computeWeakEtag('u1', '2026-01-01');
    expect(ifNoneMatchHits(`"x", ${tag}`, tag)).toBe(true);
    expect(ifNoneMatchHits(tag.replace('W/', ''), tag)).toBe(true);
    expect(ifNoneMatchHits('*', tag)).toBe(true);
    expect(ifNoneMatchHits('"other"', tag)).toBe(false);
    expect(ifNoneMatchHits(undefined, tag)).toBe(false);
  });
});
