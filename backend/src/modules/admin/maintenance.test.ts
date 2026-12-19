import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';

const { store, mockAuditCreate, mockAuditFindFirst, mockAuditFindMany } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  mockAuditCreate: vi.fn(),
  mockAuditFindFirst: vi.fn(),
  mockAuditFindMany: vi.fn(),
}));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    configAuditLog: {
      create: mockAuditCreate,
      findFirst: mockAuditFindFirst,
      findMany: mockAuditFindMany,
    },
    auditLog: { create: vi.fn(), findMany: vi.fn() },
    $disconnect: vi.fn(),
  },
}));

vi.mock('../../db/redis.js', () => ({
  redis: {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
    zcount: vi.fn().mockResolvedValue(0),
    zadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    quit: vi.fn().mockResolvedValue('OK'),
  },
}));

vi.mock('jsonwebtoken', () => ({ default: { verify: vi.fn() } }));

const jwt = await import('jsonwebtoken');
const { MAINTENANCE_WRITES_KEY } = await import('./maintenance.service.js');

const BASE = '/api/v1';

function asAdmin(): void {
  vi.mocked(jwt.default.verify).mockReturnValue({
    userId: 'admin-1',
    sub: 'admin-1',
    stellarAddress: 'GADMIN',
    role: 'admin',
  } as never);
}

function asUser(): void {
  vi.mocked(jwt.default.verify).mockReturnValue({
    userId: 'user-1',
    sub: 'user-1',
    stellarAddress: 'GUSER',
    role: 'user',
  } as never);
}

const auth = { Authorization: 'Bearer token' };

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  asAdmin();
  mockAuditFindFirst.mockResolvedValue(null);
  mockAuditCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'audit-1',
    txHash: null,
    createdAt: new Date('2026-12-18T00:00:00Z'),
    ...data,
  }));
});

describe('maintenance mode for writes (issue #1922)', () => {
  it('blocks writes with 503 and leaves reads working while enabled', async () => {
    store.set(MAINTENANCE_WRITES_KEY, '1');
    const app = createApp();

    const write = await request(app).post(`${BASE}/tips/prepare`).send({});
    expect(write.status).toBe(503);
    expect(write.body.error.code).toBe('MAINTENANCE_MODE');
    expect(write.headers['retry-after']).toBe('60');

    for (const method of ['put', 'patch', 'delete'] as const) {
      const res = await request(app)[method](`${BASE}/profiles/me`).send({});
      expect(res.status).toBe(503);
    }

    const read = await request(app).get('/health');
    expect(read.status).not.toBe(503);
    const apiRead = await request(app).get(`${BASE}/tips`);
    expect(apiRead.status).not.toBe(503);
  });

  it('lets writes through when the flag is off', async () => {
    const res = await request(createApp()).post(`${BASE}/tips/prepare`).send({});
    expect(res.status).not.toBe(503);
  });

  it('fails open when Redis is unavailable', async () => {
    const { redis } = await import('../../db/redis.js');
    vi.mocked(redis.get).mockRejectedValueOnce(new Error('redis down'));
    const res = await request(createApp()).post(`${BASE}/tips/prepare`).send({});
    expect(res.status).not.toBe(503);
  });

  it('keeps authentication writable so operators can still sign in', async () => {
    store.set(MAINTENANCE_WRITES_KEY, '1');
    const res = await request(createApp()).post(`${BASE}/auth/refresh`).send({});
    expect(res.status).not.toBe(503);
  });

  it('enables the flag through the admin endpoint and audits it with a reason', async () => {
    const app = createApp();
    const res = await request(app)
      .put(`${BASE}/admin/config/maintenance`)
      .set(auth)
      .send({ enabled: true, reason: 'Database migration' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ writesBlocked: true });
    expect(store.get(MAINTENANCE_WRITES_KEY)).toBe('1');
    expect(mockAuditCreate).toHaveBeenCalledOnce();
    expect(mockAuditCreate.mock.calls[0][0].data).toMatchObject({
      actorId: 'admin-1',
      action: 'admin.config.maintenance.enable',
      target: 'maintenance.writes',
      before: { writesBlocked: false },
      after: { writesBlocked: true },
      reason: 'Database migration',
    });

    const blocked = await request(app).post(`${BASE}/tips/prepare`).send({});
    expect(blocked.status).toBe(503);
  });

  it('can be disabled while writes are blocked, restoring writes', async () => {
    store.set(MAINTENANCE_WRITES_KEY, '1');
    const app = createApp();

    const res = await request(app)
      .put(`${BASE}/admin/config/maintenance`)
      .set(auth)
      .send({ enabled: false, reason: 'Migration finished' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ writesBlocked: false });
    expect(store.has(MAINTENANCE_WRITES_KEY)).toBe(false);
    expect(mockAuditCreate.mock.calls[0][0].data).toMatchObject({
      action: 'admin.config.maintenance.disable',
      before: { writesBlocked: true },
      after: { writesBlocked: false },
    });

    const write = await request(app).post(`${BASE}/tips/prepare`).send({});
    expect(write.status).not.toBe(503);
  });

  it('requires a reason', async () => {
    const res = await request(createApp())
      .put(`${BASE}/admin/config/maintenance`)
      .set(auth)
      .send({ enabled: true });

    expect(res.status).toBe(400);
    expect(store.has(MAINTENANCE_WRITES_KEY)).toBe(false);
    expect(mockAuditCreate).not.toHaveBeenCalled();
  });

  it('rolls the flag back if the audit entry cannot be written', async () => {
    mockAuditCreate.mockRejectedValueOnce(new Error('db down'));
    const res = await request(createApp())
      .put(`${BASE}/admin/config/maintenance`)
      .set(auth)
      .send({ enabled: true, reason: 'Database migration' });

    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(store.has(MAINTENANCE_WRITES_KEY)).toBe(false);
  });

  it('rejects non-admin callers', async () => {
    asUser();
    const res = await request(createApp())
      .put(`${BASE}/admin/config/maintenance`)
      .set(auth)
      .send({ enabled: true, reason: 'Database migration' });

    expect(res.status).toBe(403);
    expect(store.has(MAINTENANCE_WRITES_KEY)).toBe(false);
  });

  it('reports the current state on GET', async () => {
    store.set(MAINTENANCE_WRITES_KEY, '1');
    const res = await request(createApp()).get(`${BASE}/admin/config/maintenance`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ writesBlocked: true });
  });
});

describe('config audit log (issue #1923)', () => {
  it('defaults "before" to the last recorded value for the same target', async () => {
    mockAuditFindFirst.mockResolvedValueOnce({ after: { feeBps: 100 } });
    const { recordConfigChange } = await import('./configAudit.service.js');

    await recordConfigChange({
      actorId: 'admin-1',
      action: 'admin.config.set_fee',
      target: 'fee_bps',
      after: { feeBps: 250 },
      context: { reason: 'Quarterly fee review', ipAddress: '203.0.113.7' },
      result: 'submitted',
      txHash: 'abc',
    });

    expect(mockAuditCreate.mock.calls[0][0].data).toMatchObject({
      actorId: 'admin-1',
      before: { feeBps: 100 },
      after: { feeBps: 250 },
      ipAddress: '203.0.113.7',
      reason: 'Quarterly fee review',
      result: 'submitted',
      txHash: 'abc',
    });
  });

  it('queries audit logs with filters and pagination', async () => {
    mockAuditFindMany.mockResolvedValueOnce([
      {
        id: 'a1',
        actorId: 'admin-1',
        action: 'admin.config.set_fee',
        target: 'fee_bps',
        before: { feeBps: 100 },
        after: { feeBps: 250 },
        ipAddress: '203.0.113.7',
        reason: 'Quarterly fee review',
        result: 'submitted',
        txHash: 'abc',
        createdAt: new Date('2026-12-18T00:00:00Z'),
      },
    ]);

    const res = await request(createApp())
      .get(`${BASE}/admin/config/audit-logs?target=fee_bps&actorId=admin-1&limit=5`)
      .set(auth);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ before: { feeBps: 100 }, after: { feeBps: 250 }, reason: 'Quarterly fee review' });
    expect(mockAuditFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { target: 'fee_bps', actorId: 'admin-1' },
        take: 5,
        orderBy: { createdAt: 'desc' },
      }),
    );
  });

  it('rejects an invalid audit query', async () => {
    const res = await request(createApp()).get(`${BASE}/admin/config/audit-logs?limit=0`).set(auth);
    expect(res.status).toBe(400);
  });

  it('requires a reason on every contract config submit schema', async () => {
    const schemas = await import('./config.schema.js');
    const base = { signedTxXdr: 'xdr' };
    expect(schemas.submitSetFeeSchema.safeParse({ ...base, feeBps: 100 }).success).toBe(false);
    expect(schemas.submitSetMinTipAmountSchema.safeParse({ ...base, amount: '1' }).success).toBe(false);
    expect(schemas.submitSetMinWithdrawalAmountSchema.safeParse({ ...base, amount: '1' }).success).toBe(false);
    expect(schemas.submitPauseSchema.safeParse({ ...base, paused: true }).success).toBe(false);
    expect(schemas.submitPauseSchema.safeParse({ ...base, paused: true, reason: 'ab' }).success).toBe(false);
    expect(schemas.submitPauseSchema.safeParse({ ...base, paused: true, reason: 'incident #12' }).success).toBe(true);
  });
});
