import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockGetCreator, mockGetDefault } = vi.hoisted(() => ({
  mockGetCreator: vi.fn(),
  mockGetDefault: vi.fn(),
}));

vi.mock('./og.service.js', () => ({
  getCreatorOgImage: mockGetCreator,
  getDefaultOgImage: mockGetDefault,
}));

import { getCreatorOgImage } from './og.controller.js';

const app = express();
app.get('/og/creators/:name', getCreatorOgImage);

describe('OG controller cache headers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCreator.mockResolvedValue({ buffer: Buffer.from('PNG'), contentType: 'image/png' });
    mockGetDefault.mockResolvedValue({ buffer: Buffer.from('DEFAULT'), contentType: 'image/png' });
  });

  it('sets CDN-friendly Cache-Control on creator images', async () => {
    const res = await request(app).get('/og/creators/alice.png');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=3600, stale-while-revalidate=86400');
    expect(res.headers.etag).toBeDefined();
  });

  it('sets the same headers on the default fallback image', async () => {
    mockGetCreator.mockResolvedValue(null);
    const res = await request(app).get('/og/creators/ghost.png');
    expect(res.headers['cache-control']).toBe('public, max-age=3600, stale-while-revalidate=86400');
  });

  it('answers conditional requests with 304', async () => {
    const first = await request(app).get('/og/creators/alice.png');
    const res = await request(app).get('/og/creators/alice.png').set('If-None-Match', first.headers.etag);
    expect(res.status).toBe(304);
  });
});
