#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const [summaryArg, baselineArg] = process.argv.slice(2);
if (!summaryArg || !baselineArg) {
  throw new Error('Usage: node scripts/compare-load-baseline.mjs <summary.json> <baseline.json>');
}

const [summary, baseline] = await Promise.all(
  [summaryArg, baselineArg].map(async (path) =>
    JSON.parse(await readFile(resolve(repositoryRoot, path), 'utf8')),
  ),
);
if (!baseline.limits || typeof baseline.limits !== 'object' || Array.isArray(baseline.limits)) {
  throw new Error('Baseline must contain a limits object');
}

const metrics = summary.metrics ?? {};
const value = (metric, field) => metrics[metric]?.values?.[field];
const observed = {
  http_req_failed_rate: value('http_req_failed', 'rate'),
  http_req_duration_p50_ms: value('http_req_duration', 'p(50)'),
  http_req_duration_p95_ms: value('http_req_duration', 'p(95)'),
  http_req_duration_p99_ms: value('http_req_duration', 'p(99)'),
  rpc_failures_rate: value('rpc_failures', 'rate'),
};

const failures = Object.entries(baseline.limits).flatMap(([name, limit]) => {
  const actual = observed[name];
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return [`${name}: missing or invalid k6 metric`];
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0) return [`${name}: baseline limit must be finite and non-negative`];
  return actual > limit ? [`${name}: ${actual} exceeds ${limit}`] : [];
});

console.table(Object.entries(baseline.limits).map(([name, limit]) => ({
  metric: name,
  actual: observed[name],
  allowed: limit,
  result: typeof observed[name] === 'number' && Number.isFinite(observed[name]) &&
    typeof limit === 'number' && Number.isFinite(limit) && observed[name] <= limit ? 'PASS' : 'FAIL',
})));
if (failures.length) throw new Error(`Load-test regression detected:\n${failures.join('\n')}`);
