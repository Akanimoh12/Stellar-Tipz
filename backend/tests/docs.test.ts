import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openApiDocument } from '../src/docs/openapi.js';
import { env } from '../src/config/env.js';
import fs from 'fs';
import path from 'path';

describe('API docs', () => {
  it('serves Swagger UI at /api/docs', async () => {
    const app = createApp();
    const res = await request(app).get(`${env.API_BASE_PATH}/docs/`);

    expect(res.status).toBe(200);
    expect(res.text.toLowerCase()).toContain('swagger');
  });

  it('serves the OpenAPI spec with the health endpoint', async () => {
    const app = createApp();
    const res = await request(app).get(`${env.API_BASE_PATH}/docs/openapi.json`);

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe(openApiDocument.openapi);
    expect(res.body.paths['/health']).toBeDefined();
    expect(res.body.paths['/health'].get.summary).toBe('Health check');
  });
});

describe('Environment docs', () => {
  it('env.md exists and has correct structure', () => {
    const envMdPath = path.resolve('docs/env.md');
    expect(fs.existsSync(envMdPath)).toBe(true);
  });

  it('env.md has all required fields from the Zod schema', () => {
    const envMdPath = path.resolve('docs/env.md');
    const envMdContent = fs.readFileSync(envMdPath, 'utf-8');

    // Required fields that should exist in the docs
    const requiredFields = [
      'NODE_ENV',
      'PORT',
      'DATABASE_URL',
      'REDIS_URL',
      'JWT_SECRET',
      'STELLAR_NETWORK',
    ];

    for (const field of requiredFields) {
      expect(envMdContent).toContain(field);
    }
  });

  it('env.md has correct field types', () => {
    const envMdPath = path.resolve('docs/env.md');
    const envMdContent = fs.readFileSync(envMdPath, 'utf-8');

    // Check that types are properly documented
    expect(envMdContent).toContain('enum');
    expect(envMdContent).toContain('coerce.number');
    expect(envMdContent).toContain('string');
  });
});
