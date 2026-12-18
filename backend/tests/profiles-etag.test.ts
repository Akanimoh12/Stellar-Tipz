import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/profiles/profiles.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/modules/profiles/profiles.service.js')>()),
  getProfileById: vi.fn(),
  getProfileByUsername: vi.fn(),
  getProfileByAddress: vi.fn(),
}));

import { routerApp } from './helpers/routerApp.js';
import { profilesRouter } from '../src/modules/profiles/profiles.routes.js';
import * as service from '../src/modules/profiles/profiles.service.js';
import { computeWeakEtag, ifNoneMatchHits } from '../src/common/utils/etag.js';

const app = routerApp({ '/profiles': profilesRouter });
const profile = (updatedAt: string) => ({
  id: 'u1', stellarAddress: 'GU1', username: 'alice', displayName: null, bio: null,
  imageUrl: null, avatarCid: null, xHandle: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: new Date(updatedAt).toISOString(),
});
const mockUser = (updatedAt: string) => {
  for (const fn of [service.getProfileById, service.getProfileByUsername, service.getProfileByAddress]) {
    vi.mocked(fn).mockResolvedValue(profile(updatedAt) as never);
  }
};

describe('profile ETag support (#1896)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser('2026-02-01T00:00:00Z');
  });

  it('returns a weak ETag on profile responses', async () => {
    const res = await request(app).get('/api/v1/profiles/u1');
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(computeWeakEtag('u1', '2026-02-01T00:00:00.000Z'));
    expect(res.headers.etag).toMatch(/^W\//);
    expect(res.body.data.id).toBe('u1');
  });

  it.each(['/api/v1/profiles/u1', '/api/v1/profiles/username/alice', '/api/v1/profiles/address/GU1'])(
    'returns 304 for an unchanged profile at %s',
    async (path) => {
      const first = await request(app).get(path);
      expect(first.status).toBe(200);
      const second = await request(app).get(path).set('If-None-Match', first.headers.etag);
      expect(second.status).toBe(304);
      expect(second.text).toBe('');
    },
  );

  it('returns 200 with a new ETag once the profile changes', async () => {
    const first = await request(app).get('/api/v1/profiles/u1');
    mockUser('2026-03-01T00:00:00Z');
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
