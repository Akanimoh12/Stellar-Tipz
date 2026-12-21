#!/usr/bin/env node
/**
 * Generate the OpenAPI document from the running backend API.
 *
 * Usage: npx tsx scripts/generate-openapi-spec.ts [output-path]
 * Default output: backend/openapi-generated.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outputPath = process.argv[2] || path.join(__dirname, '../openapi-generated.json');
const port = process.env.PORT || '4000';
const apiBasePath = process.env.API_BASE_PATH || '/api/v1';
const specUrl = `http://127.0.0.1:${port}${apiBasePath}/docs/openapi.json`;
const startupTimeoutMs = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function isServerReady(): Promise<boolean> {
  try {
    const response = await fetch(specUrl);
    return response.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(`Starting backend server; waiting for ${specUrl}...`);
  const server = spawn('npm', ['run', 'dev'], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    env: process.env,
  });

  let ready = false;
  const deadline = Date.now() + startupTimeoutMs;
  while (!ready && Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Backend server exited before becoming ready (code ${server.exitCode})`);
    }
    ready = await isServerReady();
    if (!ready) await sleep(250);
  }

  if (!ready) {
    server.kill('SIGTERM');
    throw new Error(`Backend server did not expose OpenAPI within ${startupTimeoutMs}ms`);
  }

  try {
    const response = await fetch(specUrl);
    if (!response.ok) throw new Error(`OpenAPI endpoint returned HTTP ${response.status}`);
    const spec = await response.json() as { paths?: Record<string, unknown> };
    const routeCount = Object.keys(spec.paths ?? {}).length;
    if (routeCount < 1) throw new Error('OpenAPI document contains no paths');
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');
    console.log(`Wrote ${routeCount} OpenAPI paths to ${outputPath}`);
  } finally {
    server.kill('SIGTERM');
  }
}

main().catch((error: unknown) => {
  console.error('OpenAPI generation failed:', error);
  process.exitCode = 1;
});
