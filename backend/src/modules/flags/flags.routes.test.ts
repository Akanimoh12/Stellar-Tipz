import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockEvaluate, mockList, mockCreate, mockGet, mockUpdate, mockDelete, mockAudit, authState } = vi.hoisted(
  () => ({
    mockEvaluate: vi.fn(),
    mockList: vi.fn(),
    mockCreate: vi.fn(),
    mockGet: vi.fn(),
    mockUpdate: vi.fn(),
    mockDelete: vi.fn(),
    mockAudit: vi.fn(),
    authState: { userId: undefined as string | undefined, role: 'user' },
  }),
);

vi.mock('./flags.service.js', () => ({
  evaluateFlagsForUser: mockEvaluate,
  listFlags: mockList,
  createFlag: mockCreate,
  getFlag: mockGet,
  updateFlag: mockUpdate,
  deleteFlag: mockDelete,
}));
vi.mock('../admin/admin.service.js', () => ({ logAuditAction: mockAudit }));
vi.mock('../auth/auth.middleware.js', () => ({
  optionalAuth: (req: any, _res: any, next: any) => {
    if (authState.userId) req.auth = { userId: authState.userId };
    next();
  },
  requireAuth: (req: any, _res: any, next: any) => {
    if (!authState.userId) return next(Object.assign(new Error('unauthorized'), { statusCode: 401 }));
    req.auth = { userId: authState.userId };
    next();
  },
  requireRole: (role: string) => (_req: any, _res: any, next: any) =>
    authState.role === role ? next() : next(Object.assign(new Error('forbidden'), { statusCode: 403 })),
}));

import { adminFlagsRouter, flagsRouter } from './flags.routes.js';

const app = express();
app.use(express.json());
app.use('/flags', flagsRouter);
app.use('/admin/flags', adminFlagsRouter);
app.use((err: any, _req: any, res: any, _next: any) => {
  res.status(err.statusCode ?? (err.name === 'ZodError' ? 400 : 500)).json({ error: err.message });
});

const flag = { key: 'tips.new_flow', enabled: true, rolloutPercentage: 25, description: null };

describe('GET /flags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.userId = undefined;
    authState.role = 'user';
    mockEvaluate.mockResolvedValue({ 'tips.new_flow': true });
  });

  it('returns the flat flag map with a 60s private cache header', async () => {
    const res = await request(app).get('/flags');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ 'tips.new_flow': true });
    expect(res.headers['cache-control']).toBe('private, max-age=60');
  });

  it('evaluates for the authenticated user', async () => {
    authState.userId = 'user-1';
    await request(app).get('/flags');
    expect(mockEvaluate).toHaveBeenCalledWith('user-1');
  });

  it('falls back to ?userId= for anonymous clients, preferring the token user', async () => {
    await request(app).get('/flags?userId=anon-9');
    expect(mockEvaluate).toHaveBeenLastCalledWith('anon-9');

    authState.userId = 'user-1';
    await request(app).get('/flags?userId=anon-9');
    expect(mockEvaluate).toHaveBeenLastCalledWith('user-1');
  });
});

describe('admin flag CRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.userId = 'admin-1';
    authState.role = 'admin';
    mockAudit.mockResolvedValue({});
  });

  it('rejects anonymous and non-admin callers', async () => {
    authState.userId = undefined;
    expect((await request(app).get('/admin/flags')).status).toBe(401);

    authState.userId = 'user-1';
    authState.role = 'user';
    expect((await request(app).post('/admin/flags').send({ key: 'a' })).status).toBe(403);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('lists flags', async () => {
    mockList.mockResolvedValue([flag]);
    const res = await request(app).get('/admin/flags');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([flag]);
  });

  it('creates a flag with defaults and audits it', async () => {
    mockCreate.mockResolvedValue(flag);
    const res = await request(app).post('/admin/flags').send({ key: 'tips.new_flow' });
    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith({ key: 'tips.new_flow', enabled: false, rolloutPercentage: 100 });
    expect(mockAudit).toHaveBeenCalledWith('admin-1', 'admin.flags.create', 'tips.new_flow', { after: flag });
  });

  it.each([
    { key: 'Bad Key' },
    { key: 'ok', rolloutPercentage: 101 },
    { key: 'ok', rolloutPercentage: 1.5 },
    { key: 'ok', extra: true },
  ])('rejects invalid create body %j', async (body) => {
    const res = await request(app).post('/admin/flags').send(body);
    expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('updates a flag and audits before/after', async () => {
    const after = { ...flag, enabled: false };
    mockGet.mockResolvedValue(flag);
    mockUpdate.mockResolvedValue(after);
    const res = await request(app).patch('/admin/flags/tips.new_flow').send({ enabled: false });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith('tips.new_flow', { enabled: false });
    expect(mockAudit).toHaveBeenCalledWith('admin-1', 'admin.flags.update', 'tips.new_flow', { before: flag, after });
  });

  it('rejects an empty update', async () => {
    const res = await request(app).patch('/admin/flags/tips.new_flow').send({});
    expect(res.status).toBe(400);
  });

  it('deletes a flag and audits it', async () => {
    mockGet.mockResolvedValue(flag);
    mockDelete.mockResolvedValue(undefined);
    const res = await request(app).delete('/admin/flags/tips.new_flow');
    expect(res.status).toBe(204);
    expect(mockAudit).toHaveBeenCalledWith('admin-1', 'admin.flags.delete', 'tips.new_flow', { before: flag });
  });
});
