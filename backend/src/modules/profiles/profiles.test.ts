import request from 'supertest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createApp } from '../../app.js';

const PROFILE_UPDATE_RATE_LIMIT_MAX = 5;

const {
  mockFindUnique,
  mockFindFirst,
  mockUpdate,
  mockCreate,
  mockHistoryFindFirst,
  mockHistoryCreate,
  mockRedisGet,
  mockRedisSetex,
  mockRedisDel,
} =
  vi.hoisted(() => ({
    mockFindUnique: vi.fn(),
    mockFindFirst: vi.fn(),
    mockUpdate: vi.fn(),
    mockCreate: vi.fn(),
    mockHistoryFindFirst: vi.fn(),
    mockHistoryCreate: vi.fn(),
    mockRedisGet: vi.fn(),
    mockRedisSetex: vi.fn(),
    mockRedisDel: vi.fn(),
  }));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    user: {
      findUnique: mockFindUnique,
      findFirst: mockFindFirst,
      update: mockUpdate,
      create: mockCreate,
    },
    usernameHistory: {
      findFirst: mockHistoryFindFirst,
      create: mockHistoryCreate,
    },
    tip: {
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: null } }),
    },
    $disconnect: vi.fn(),
  },
  prismaIncludingDeleted: {
    user: {
      findUnique: mockFindUnique,
      update: mockUpdate,
    },
  },
}));

vi.mock('../../db/redis.js', () => ({
  redis: {
    get: mockRedisGet,
    setex: mockRedisSetex,
    del: mockRedisDel,
  },
}));

vi.mock('jsonwebtoken', () => ({
  default: {
    verify: vi.fn(() => ({
      userId: 'user-1',
      stellarAddress: 'GABCDEF123456789012345678901234567890123456789012345678901234',
      role: 'user',
      scopes: [],
    })),
  },
  verify: vi.fn(() => ({
    userId: 'user-1',
    stellarAddress: 'GABCDEF123456789012345678901234567890123456789012345678901234',
    role: 'user',
    scopes: [],
  })),
}));

vi.mock('node:crypto', async () => {
  const actual = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  const randomBytes = vi.fn(() => Buffer.from('abcdef1234567890abcdef1234567890'));
  const randomUUID = vi.fn(() => 'test-uuid-1234');
  return {
    ...actual,
    default: { ...actual.default, randomBytes, randomUUID },
    randomBytes,
    randomUUID,
  };
});

const validAddress = 'GF5YV3FQRHRMA7IQWCZKGRRJ5P7CEPIVBQLM4X2FEHS2IU57KF3U4CLN';
const authHeader = 'Bearer mock-token';

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    stellarAddress: validAddress,
    username: 'testuser',
    displayName: null,
    bio: null,
    imageUrl: null,
    avatarCid: null,
    xHandle: null,
    creditScore: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

describe('GET /api/v1/profiles/by-address/:address', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 404 when profile is not found', async () => {
    mockFindUnique.mockResolvedValue(null);
    mockRedisGet.mockResolvedValue(null);

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 404 when profile is soft-deleted', async () => {
    mockRedisGet.mockResolvedValue(null);
    mockFindUnique.mockResolvedValue(makeUser({ deletedAt: new Date() }));

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns the profile when found and active', async () => {
    mockRedisGet.mockResolvedValue(null);
    mockFindUnique.mockResolvedValue(makeUser());

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(200);
    expect(res.body.data.stellarAddress).toBe(validAddress);
    expect(res.body.data.username).toBe('testuser');
  });

  it('includes creditScore and creditTier in response', async () => {
    mockRedisGet.mockResolvedValue(null);
    mockFindUnique.mockResolvedValue(makeUser({ creditScore: { value: 750 } }));

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(200);
    expect(res.body.data.creditScore).toBe(750);
    expect(res.body.data.creditTier).toBe('Gold');
  });

  it('returns creditScore as null when not set', async () => {
    mockRedisGet.mockResolvedValue(null);
    mockFindUnique.mockResolvedValue(makeUser({ creditScore: null }));

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(200);
    expect(res.body.data.creditScore).toBeNull();
    expect(res.body.data.creditTier).toBe('New');
  });

  it('returns cached profile on subsequent requests', async () => {
    const cachedProfile = {
      id: 'user-1',
      stellarAddress: validAddress,
      username: 'cacheduser',
      displayName: null,
      bio: null,
      imageUrl: null,
      avatarCid: null,
      xHandle: null,
      creditScore: 800,
      creditTier: 'Gold',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    mockRedisGet.mockResolvedValue(JSON.stringify(cachedProfile));

    const app = createApp();
    const res = await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('cacheduser');
    expect(res.body.data.creditScore).toBe(800);
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it('caches profile after first DB read', async () => {
    mockRedisGet.mockResolvedValue(null);
    mockRedisSetex.mockResolvedValue('OK');
    mockFindUnique.mockResolvedValue(makeUser({ creditScore: { value: 650 } }));

    const app = createApp();
    await request(app).get(`/api/v1/profiles/by-address/${validAddress}`);
    expect(mockRedisSetex).toHaveBeenCalled();
  });
});

describe('GET /api/v1/profiles/by-username/:username', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 404 when profile not found', async () => {
    mockFindUnique.mockResolvedValue(null);

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/by-username/nonexistent');
    expect(res.status).toBe(404);
  });

  it('returns 404 when profile is soft-deleted (#1644)', async () => {
    mockFindUnique.mockResolvedValue(
      makeUser({ username: 'deleted_creator', deletedAt: new Date() }),
    );

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/by-username/deleted_creator');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns profile when found', async () => {
    mockFindUnique.mockResolvedValue(
      makeUser({ username: 'testuser', creditScore: { value: 850 } }),
    );

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/by-username/testuser');
    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('testuser');
    expect(res.body.data.creditScore).toBe(850);
    expect(res.body.data.creditTier).toBe('Platinum');
  });

  it('returns a permanent redirect for a recently released username', async () => {
    mockFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeUser({ username: 'newname' }));
    mockHistoryFindFirst.mockResolvedValueOnce({
      username: 'oldname',
      userId: 'user-1',
      changedAt: new Date('2026-12-01T00:00:00Z'),
    });

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/by-username/oldname');

    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('/api/v1/profiles/by-username/newname');
    expect(res.body.data).toMatchObject({
      redirected: true,
      fromUsername: 'oldname',
      toUsername: 'newname',
      redirectTo: { username: 'newname' },
    });
    expect(mockHistoryFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        reservedUntil: expect.objectContaining({ gt: expect.any(Date) }),
      }),
    }));
  });
});

describe('PATCH /api/v1/profiles/reactivate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 without auth', async () => {
    const app = createApp();
    const res = await request(app).patch('/api/v1/profiles/reactivate').send({});
    expect(res.status).toBe(401);
  });

  it('returns 400 when profile is not deactivated', async () => {
    mockFindUnique.mockResolvedValue(makeUser({ deletedAt: null }));

    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/reactivate')
      .set('Authorization', authHeader)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('Profile is not deactivated');
  });

  it('reactivates a soft-deleted profile', async () => {
    mockFindUnique.mockResolvedValue(makeUser({ deletedAt: new Date() }));
    mockUpdate.mockResolvedValue(makeUser({ deletedAt: null }));

    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/reactivate')
      .set('Authorization', authHeader)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.stellarAddress).toBe(validAddress);
  });

  it('invalidates cache on reactivation', async () => {
    mockFindUnique.mockResolvedValue(makeUser({ deletedAt: new Date() }));
    mockUpdate.mockResolvedValue(makeUser({ deletedAt: null }));

    const app = createApp();
    await request(app)
      .patch('/api/v1/profiles/reactivate')
      .set('Authorization', authHeader)
      .send({});
    expect(mockRedisDel).toHaveBeenCalled();
  });
});

describe('POST /api/v1/profiles/image', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 without auth', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/profiles/image')
      .send({ dataUrl: 'data:image/png;base64,abc' });
    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid dataUrl', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/profiles/image')
      .set('Authorization', authHeader)
      .send({ dataUrl: 'not-a-data-url' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('uploads image and stores CID', async () => {
    mockFindUnique.mockResolvedValue(makeUser());
    mockUpdate.mockResolvedValue(makeUser({ avatarCid: 'sim-abcdef123456' }));

    const app = createApp();
    const res = await request(app)
      .post('/api/v1/profiles/image')
      .set('Authorization', authHeader)
      .send({ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(res.status).toBe(200);
    expect(res.body.data.profileImageCid).toBeDefined();
  });
});

describe('GET /api/v1/profiles/check-username', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns available=true when username is free', async () => {
    mockFindFirst.mockResolvedValue(null);

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=newuser');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: true });
  });

  it('returns available=false when username is taken', async () => {
    mockFindFirst.mockResolvedValue(makeUser({ username: 'testuser' }));

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=testuser');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: false });
  });

  it('returns available=false when username taken with different case', async () => {
    mockFindFirst.mockResolvedValue(makeUser({ username: 'TestUser' }));

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=testuser');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: false });
  });

  it('returns available=false for a recently released username', async () => {
    mockFindFirst.mockResolvedValue(null);
    mockHistoryFindFirst.mockResolvedValueOnce({ id: 'history-1' });

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=oldname');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: false });
  });

  it('keeps a deleted username reserved', async () => {
    mockFindFirst.mockResolvedValue(makeUser({ username: 'testuser', deletedAt: new Date() }));

    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=testuser');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: false });
    expect(mockFindFirst).toHaveBeenCalledWith({
      where: {
        username: { equals: 'testuser', mode: 'insensitive' },
        deletedAt: null,
      },
    });
  });

  it('returns validation error for invalid username', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/profiles/check-username?username=ab');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('PATCH /api/v1/profiles/me', () => {
  const now = new Date();
  const activeUser = {
    id: 'user-1',
    stellarAddress: validAddress,
    username: 'oldname',
    profileImageCid: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 without auth', async () => {
    const app = createApp();
    const res = await request(app).patch('/api/v1/profiles/me').send({ username: 'newname' });
    expect(res.status).toBe(401);
  });

  it('returns 400 for an invalid username (too short)', async () => {
    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/me')
      .set('Authorization', authHeader)
      .send({ username: 'ab' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('updates the profile username', async () => {
    mockFindUnique.mockResolvedValue(activeUser);
    mockFindFirst.mockResolvedValue(null);
    mockUpdate.mockResolvedValue({ ...activeUser, username: 'newname' });

    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/me')
      .set('Authorization', authHeader)
      .send({ username: 'newname' });
    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('newname');
    expect(mockHistoryCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        username: 'oldname',
        userId: 'user-1',
        reservedUntil: expect.any(Date),
      }),
    }));
  });

  it('rejects a username that is still in its 30-day reservation window', async () => {
    mockFindUnique.mockResolvedValueOnce({ ...activeUser, username: 'currentname' });
    mockFindFirst.mockResolvedValueOnce(null);
    mockHistoryFindFirst.mockResolvedValueOnce({ id: 'history-1' });

    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/me')
      .set('Authorization', authHeader)
      .send({ username: 'oldname' });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('reserved');
  });

  it('returns 409 when the new username is already taken', async () => {
    mockFindUnique.mockResolvedValueOnce(activeUser);
    mockFindFirst.mockResolvedValueOnce({ id: 'user-2', username: 'newname' });

    const app = createApp();
    const res = await request(app)
      .patch('/api/v1/profiles/me')
      .set('Authorization', authHeader)
      .send({ username: 'newname' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});

describe('PATCH /api/v1/profiles/me — rate limiting', () => {
  it('returns 429 after exceeding the rate limit', async () => {
    const now = new Date();
    const activeUser = {
      id: 'user-1',
      stellarAddress: validAddress,
      username: 'testuser',
      profileImageCid: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    mockFindUnique.mockResolvedValue(activeUser);
    mockFindFirst.mockResolvedValue(null);
    mockUpdate.mockResolvedValue({ ...activeUser, username: 'updated' });

    const app = createApp();
    const statuses: number[] = [];

    // Send more requests than the limit allows to guarantee hitting 429
    for (let i = 0; i < PROFILE_UPDATE_RATE_LIMIT_MAX + 1; i++) {
      const res = await request(app)
        .patch('/api/v1/profiles/me')
        .set('Authorization', authHeader)
        .send({ username: `user${i}` });
      statuses.push(res.status);
    }

    expect(statuses).toContain(429);
  });
});
