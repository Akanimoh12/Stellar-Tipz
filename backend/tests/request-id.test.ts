import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('request correlation IDs', () => {
  it('returns and echoes a request ID in error responses', async () => {
    const requestId = 'support-trace-1745';
    const response = await request(createApp())
      .get('/missing-route')
      .set('x-request-id', requestId);

    expect(response.status).toBe(404);
    expect(response.headers['x-request-id']).toBe(requestId);
    expect(response.body.error.requestId).toBe(requestId);
  });
});
