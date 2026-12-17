/** HTTP-level tests: auth and replay rate limiting (#1906). */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../auth/auth.middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.auth = { userId: 'u1', stellarAddress: 'G', role: 'user', scopes: [] };
    next();
  },
}));
vi.mock('./webhooks.service.js', () => ({
  replayDelivery: vi.fn(async () => ({ deliveryId: 'd2', replayOf: 'd1' })),
  sendTestPing: vi.fn(async () => ({ delivered: true, responseStatus: 200, latencyMs: 5 })),
}));

import { webhooksRouter } from './webhooks.routes.js';

const app = express().use('/webhooks', webhooksRouter);

describe('webhooks routes', () => {
  it('POST /:id/test returns status and latency', async () => {
    const res = await request(app).post('/webhooks/wh1/test');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ responseStatus: 200, latencyMs: 5 });
  });

  it('rate limits replays', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await request(app).post('/webhooks/deliveries/d1/replay')).status);
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
