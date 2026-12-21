/**
 * Script that walks the Zod env schema and outputs a markdown table.
 *
 * Usage: node generate-env-docs.js > ../docs/env.md
 */

const fs = require('fs');
const path = require('path');

const envSchemaPath = path.resolve(__dirname, 'src/config/env.ts');
const envSchemaContent = fs.readFileSync(envSchemaPath, 'utf-8');

// Extract the z.object body
const bodyMatch = envSchemaContent.match(/const envSchema = z\.object\(([\s\S]*)\)/);
if (!bodyMatch) {
  console.error('❌ Could not parse env schema');
  process.exit(1);
}

const body = bodyMatch[1];

// Use matchAll for reliable global matching
const fieldRegex = /(\w+):\s(z\.\w+)(?:\([^)]*\))?/g;
const fieldMatches = [...body.matchAll(fieldRegex)];

const fields = [];

for (const m of fieldMatches) {
  const fieldName = m[1];
  const typeFull = m[2]; // e.g., z.enum or z.string

  // Build type string - extract type name and any generic args
  let typeString = typeFull.replace('z.', '');

  // Check for type arguments like z.enum(['a', 'b']) or z.string()
  const argsMatch = typeFull.match(/z\.(\w+)\((.*)\)/);
  if (argsMatch) {
    const typeName = argsMatch[1];
    const argsStr = argsMatch[2];
    // Parse args, removing quotes
    const args = argsStr
      .split(',')
      .map(a => a.trim().replace(/^['"]|['"]$/g, ''))
      .filter(a => a.length > 0);
    typeString = `${typeName}<${args.join(', ')}>`;
  }

  // Find the line containing this field
  const fieldPos = m.index;
  const lineStart = body.lastIndexOf('\n', fieldPos) + 1;
  const lineEnd = body.indexOf('\n', fieldPos);
  const fieldLine = body.substring(lineStart, lineEnd !== -1 ? lineEnd : body.length);

  // Extract default value - look for .default('value')
  let defaultVal = '—';
  const defaultMatch = fieldLine.match(/\.default\(['"]([^'"]+)['"]\)/);
  if (defaultMatch) {
    defaultVal = defaultMatch[1];
  }

  // Extract description - check for /* ... */ or // comment
  let description = '';

  // Check for /* */ block comment after the field definition
  const blockMatch = fieldLine.match(/\/\*[\s\S]*?\*\//);
  if (blockMatch) {
    description = blockMatch[0]
      .replace('/**', '')
      .replace('*/', '')
      .trim()
      .replace(/['"]/g, '');
  }

  // Check for // single-line comment at end of line
  if (!description) {
    const commentMatch = fieldLine.match(/\/\/(.+)$/);
    if (commentMatch) {
      description = commentMatch[1].trim().replace(/['"]/g, '');
    }
  }

  fields.push({
    name: fieldName,
    type: typeString,
    default: defaultVal,
    description,
  });
}

// Sort fields by name
fields.sort((a, b) => a.name.localeCompare(b.name));

// Output markdown table
console.log('| Field | Type | Default | Description |');
console.log('|-------|------|---------|-------------|');

for (const field of fields) {
  const nameEscaped = field.name.replace(/|/g, '|');
  const typeEscaped = field.type.replace(/|/g, '|');
  const defaultEscaped = field.default.replace(/|/g, '|');
  const descEscaped = field.description.replace(/|/g, '|');

  console.log(`| \`${nameEscaped}\` | ${typeEscaped} | \`${defaultEscaped}\` | ${descEscaped} |`);
}