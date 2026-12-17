import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const sourceRoot = join(process.cwd(), 'backend', 'src');
const examplePath = join(process.cwd(), 'backend', '.env.example');
const sourceFiles = [];

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else if (/\.(?:ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) sourceFiles.push(path);
  }
}

await collect(sourceRoot);
const referenced = new Set();
for (const path of sourceFiles) {
  const source = await readFile(path, 'utf8');
  for (const match of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) referenced.add(match[1]);
}

const documented = new Set();
const example = await readFile(examplePath, 'utf8');
for (const line of example.split('\n')) {
  const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/);
  if (match) documented.add(match[1]);
}

const missing = [...referenced].filter((key) => !documented.has(key)).sort();
if (missing.length) {
  console.error(`Missing from backend/.env.example: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`Environment example parity passed for ${referenced.size} backend variables.`);
