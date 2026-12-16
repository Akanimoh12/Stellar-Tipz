#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_BUDGET_CONFIG = path.join(ROOT_DIR, 'bundle-budgets.json');
const CANDIDATE_ASSET_DIRS = [
  path.join(ROOT_DIR, 'build', 'assets'),
  path.join(ROOT_DIR, 'dist', 'assets'),
];

function bytesToKb(bytes) {
  return bytes / 1024;
}

function formatKb(kb) {
  return `${kb.toFixed(2)} KB`;
}

function resolveAssetsDir(explicitDir) {
  if (explicitDir) {
    const resolved = path.resolve(explicitDir);
    if (fs.existsSync(resolved)) {
      const nestedAssets = path.join(resolved, 'assets');
      return fs.existsSync(nestedAssets) ? nestedAssets : resolved;
    }
    return null;
  }

  for (const dir of CANDIDATE_ASSET_DIRS) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function extractChunkBaseName(filename) {
  const withoutExt = filename.replace(/\.js$/, '');
  const hashIndex = withoutExt.lastIndexOf('-');
  return hashIndex > 0 ? withoutExt.slice(0, hashIndex) : withoutExt;
}

export function checkRouteBudgets({
  assetsDir,
  configPath = DEFAULT_BUDGET_CONFIG,
} = {}) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Budget config not found: ${configPath}`);
  }

  const resolvedAssetsDir = resolveAssetsDir(assetsDir);
  if (!resolvedAssetsDir) {
    throw new Error(
      `Built assets directory not found (checked ${CANDIDATE_ASSET_DIRS.join(', ')}). Run "npm run build" first.`,
    );
  }

  const budgetConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const defaultRouteBudgetKb = budgetConfig.defaultRouteBudgetKb ?? 50;
  const ignoreSet = new Set(
    (budgetConfig.ignoreChunks ?? []).map((name) => name.toLowerCase()),
  );
  const routes = budgetConfig.routes ?? [];

  const jsFiles = fs
    .readdirSync(resolvedAssetsDir)
    .filter((file) => file.endsWith('.js') && !file.endsWith('.map'))
    .sort();

  const fileMetrics = jsFiles.map((file) => {
    const fullPath = path.join(resolvedAssetsDir, file);
    const buffer = fs.readFileSync(fullPath);
    const rawBytes = buffer.length;
    const gzipBytes = zlib.gzipSync(buffer).length;
    return {
      file,
      baseName: extractChunkBaseName(file),
      rawBytes,
      gzipBytes,
      rawKb: bytesToKb(rawBytes),
      gzipKb: bytesToKb(gzipBytes),
    };
  });

  const matchedFiles = new Set();
  const rows = [];

  for (const routeEntry of routes) {
    const target = routeEntry.chunk.toLowerCase();
    const matches = fileMetrics.filter(
      (metric) => metric.baseName.toLowerCase() === target,
    );

    if (matches.length === 0) {
      continue;
    }

    for (const metric of matches) {
      matchedFiles.add(metric.file);
      const maxGzipKb = routeEntry.maxGzipKb ?? defaultRouteBudgetKb;
      const maxRawKb = routeEntry.maxRawKb ?? null;
      const gzipExceeded = metric.gzipKb > maxGzipKb;
      const rawExceeded = maxRawKb !== null && metric.rawKb > maxRawKb;

      rows.push({
        route: routeEntry.route,
        chunk: metric.file,
        rawKb: metric.rawKb,
        gzipKb: metric.gzipKb,
        maxGzipKb,
        maxRawKb,
        passed: !gzipExceeded && !rawExceeded,
      });
    }
  }

  // Enforce defaultRouteBudgetKb on any newly added route chunk not explicitly configured
  for (const metric of fileMetrics) {
    if (matchedFiles.has(metric.file)) continue;
    if (ignoreSet.has(metric.baseName.toLowerCase())) continue;

    rows.push({
      route: `(unlisted: ${metric.baseName})`,
      chunk: metric.file,
      rawKb: metric.rawKb,
      gzipKb: metric.gzipKb,
      maxGzipKb: defaultRouteBudgetKb,
      maxRawKb: null,
      passed: metric.gzipKb <= defaultRouteBudgetKb,
    });
  }

  const violations = rows.filter((row) => !row.passed);
  return {
    assetsDir: resolvedAssetsDir,
    rows,
    violations,
    passed: violations.length === 0,
  };
}

function printReport(result) {
  const header =
    'Route'.padEnd(24) +
    'Chunk'.padEnd(32) +
    'Raw'.padEnd(12) +
    'Gzip'.padEnd(12) +
    'Budget'.padEnd(12) +
    'Status';

  console.log(`\n📦 Per-Route Bundle Size Budget Check (${result.assetsDir})\n`);
  console.log('─'.repeat(header.length + 4));
  console.log(header);
  console.log('─'.repeat(header.length + 4));

  for (const row of result.rows) {
    const routeLabel =
      row.route.length > 22 ? `${row.route.slice(0, 19)}...` : row.route;
    const chunkLabel =
      row.chunk.length > 30 ? `${row.chunk.slice(0, 27)}...` : row.chunk;
    const status = row.passed ? 'PASS' : 'FAIL';

    console.log(
      routeLabel.padEnd(24) +
        chunkLabel.padEnd(32) +
        formatKb(row.rawKb).padEnd(12) +
        formatKb(row.gzipKb).padEnd(12) +
        formatKb(row.maxGzipKb).padEnd(12) +
        status,
    );
  }

  console.log('─'.repeat(header.length + 4));
  console.log(
    `Checked ${result.rows.length} route chunk(s): ${result.rows.length - result.violations.length} passed, ${result.violations.length} failed.\n`,
  );

  if (result.violations.length > 0) {
    console.error('❌ Route bundle size budget exceeded:');
    for (const v of result.violations) {
      console.error(
        `  - ${v.route} (${v.chunk}): ${formatKb(v.gzipKb)} gzipped exceeds budget of ${formatKb(v.maxGzipKb)}`,
      );
    }
    console.error();
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir' && argv[i + 1]) {
      args.assetsDir = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--config' && argv[i + 1]) {
      args.configPath = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = checkRouteBudgets(parseArgs(process.argv.slice(2)));
    printReport(result);
    if (!result.passed) {
      process.exit(1);
    }
  } catch (error) {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  }
}
