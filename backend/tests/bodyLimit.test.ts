import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

// Keep the app hermetic: the rate limiters await Redis even though test mode
// bypasses the counting, and importing the Redis client would open a socket.
vi.mock('../src/db/redis.js', () => ({
  redis: {
    zcount: vi.fn(async () => 0),
    zadd: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
  },
}));

import { createApp } from '../src/app.js';

const app = createApp();

describe('JSON body size limits (issue #1889)', () => {
  it('rejects a body over 16kb on a default route with the standard 413 envelope', async () => {
    const res = await request(app)
      .post('/api/v1/csp-reports')
      .send({ cspReport: 'x'.repeat(20 * 1024) });

    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Payload too large',
    });
    expect(res.body.error).toHaveProperty('requestId');
  });

  it('accepts a body over 16kb on an IPFS upload route (raised limit)', async () => {
    // No multipart file is sent, so the controller rejects the request as a
    // bad request — but crucially NOT as an oversized payload.
    const res = await request(app)
      .post('/api/v1/ipfs/upload')
      .send({ metadata: 'x'.repeat(20 * 1024) });

    expect(res.status).not.toBe(413);
    expect(res.status).toBe(400);
  });
});
