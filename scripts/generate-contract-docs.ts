#!/usr/bin/env node
/**
 * Generate contract ABI documentation from the contract spec.
 *
 * This script creates a deterministic markdown file documenting all contract
 * entrypoints and types extracted from the contract ABI/spec file. The file is
 * included in the Docusaurus documentation site under the "Contract" section.
 *
 * Usage:
 *   npx tsx scripts/generate-contract-docs.ts [--check] [abi-file] [output-file]
 * Defaults:
 *   abi-file:    contracts/abi/tipz_contract.spec.json
 *   output-file: docs/contract-abi.md
 */

import fs from 'fs';
import path from 'path';

const rawArgs = process.argv.slice(2);
const checkMode = rawArgs.includes('--check');
const positionalArgs = rawArgs.filter((arg) => arg !== '--check');

const abiFile = positionalArgs[0] || 'contracts/abi/tipz_contract.spec.json';
const outputFile = positionalArgs[1] || 'docs/contract-abi.md';

interface SpecFunctionInput {
  name?: string;
  type?: unknown;
}

interface SpecEntry {
  type?: string;
  name?: string;
  doc?: string;
  inputs?: SpecFunctionInput[];
  outputs?: unknown[];
  fields?: Array<{ name?: string; type?: unknown }>;
  cases?: Array<{ name?: string; value?: unknown }>;
}

function formatSpecType(specType: unknown): string {
  if (typeof specType === 'string') return specType;
  if (specType && typeof specType === 'object') {
    const obj = specType as Record<string, unknown>;
    if (typeof obj.type === 'string') {
      if (obj.element) return `${obj.type}<${formatSpecType(obj.element)}>`;
      if (obj.value) return `${obj.type}<${formatSpecType(obj.value)}>`;
      if (obj.name && typeof obj.name === 'string') return obj.name;
      return obj.type;
    }
    if (typeof obj.name === 'string') return obj.name;
  }
  return 'unknown';
}

function renderFunctionsFromSpec(entries: SpecEntry[]): string {
  const fns = entries.filter((e) => e.type === 'function' && e.name);
  if (fns.length === 0) {
    return '// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect';
  }
  return fns
    .map((fn) => {
      const params = (fn.inputs || [])
        .map((inp) => `${inp.name || 'arg'}: ${formatSpecType(inp.type)}`)
        .join(', ');
      const ret =
        fn.outputs && fn.outputs.length > 0
          ? ` -> ${fn.outputs.map(formatSpecType).join(', ')}`
          : '';
      return `fn ${fn.name}(${params})${ret};`;
    })
    .join('\n');
}

function renderTypesFromSpec(entries: SpecEntry[]): string {
  const types = entries.filter(
    (e) => (e.type === 'struct' || e.type === 'enum' || e.type === 'union' || e.type === 'errorEnum') && e.name,
  );
  if (types.length === 0) {
    return '// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect';
  }
  return types
    .map((t) => {
      if (t.type === 'struct' && t.fields) {
        const fields = t.fields
          .map((f) => `    ${f.name || 'field'}: ${formatSpecType(f.type)},`)
          .join('\n');
        return `struct ${t.name} {\n${fields}\n}`;
      }
      if (t.cases) {
        const cases = t.cases
          .map((c) => `    ${c.name || 'Variant'}${c.value !== undefined ? ` = ${String(c.value)}` : ''},`)
          .join('\n');
        return `enum ${t.name} {\n${cases}\n}`;
      }
      return `${t.type} ${t.name};`;
    })
    .join('\n\n');
}

function buildMarkdown(): string {
  if (!fs.existsSync(abiFile)) {
    console.warn(
      `⚠ ABI file not found at ${abiFile}. Generating placeholder documentation...`,
    );

    return `# Contract ABI Reference

> Auto-generated from the Soroban contract ABI.

## Overview

The Stellar Tipz smart contract is deployed on Soroban (Stellar smart contracts platform).

### Contract Details

- **Name:** tipz_contract
- **Language:** Rust (compiled to WebAssembly)
- **Location:** \`contracts/tipz/\`
- **ABI File:** \`${abiFile}\`

## Generating ABI Documentation

To generate the contract ABI, run:

\`\`\`bash
cd contracts
cargo build --target wasm32-unknown-unknown --release
bash ../scripts/generate-contract-spec.sh
npx tsx ../scripts/generate-contract-docs.ts
\`\`\`

This will create the ABI file at \`${abiFile}\`, which is then used to generate this documentation.

## See Also

- [Contract Specification](./CONTRACT_SPEC.md)
- [API Reference](./API_REFERENCE.md)
- [Smart Contract Architecture](./adr/ADR-001-soroban-choice.md)
`;
  }

  const parsed = JSON.parse(fs.readFileSync(abiFile, 'utf-8'));
  const isSpecArray = Array.isArray(parsed);

  const contractName = !isSpecArray && parsed.contract ? String(parsed.contract) : 'tipz_contract';
  const source =
    !isSpecArray && parsed.source
      ? String(parsed.source)
      : 'generated from contracts/target/wasm32-unknown-unknown/release/tipz_contract.wasm';
  const generator =
    !isSpecArray && parsed.generator
      ? String(parsed.generator)
      : 'scripts/generate-contract-spec.sh';
  const note =
    !isSpecArray && parsed.note
      ? String(parsed.note)
      : 'Run scripts/generate-contract-spec.sh and npm run docs:contract-generate after contract interface changes to refresh this reference.';

  const functionsBlock = isSpecArray
    ? renderFunctionsFromSpec(parsed as SpecEntry[])
    : '// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect';
  const typesBlock = isSpecArray
    ? renderTypesFromSpec(parsed as SpecEntry[])
    : '// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect';

  return `# Contract ABI Reference

> Auto-generated from the Soroban contract specification (\`${abiFile}\`).
> Do not edit manually — regenerate with \`npm run docs:contract-generate\`.

## Overview

The Stellar Tipz smart contract provides on-chain custody, credit scoring, leaderboards, and withdrawal logic for the tipping platform.

### Contract Details

- **Name:** ${contractName}
- **Language:** Rust (WebAssembly)
- **Location:** \`contracts/tipz/\`
- **Source:** \`${source}\`
- **Generator:** \`${generator}\`

---

## Entry Points

Entry points are the public functions that external callers (the backend or frontend) can invoke on the contract.

### Public Functions

\`\`\`rust
${functionsBlock}
\`\`\`

The contract exposes entry points via the Soroban contract ABI. See the [Contract Specification](./CONTRACT_SPEC.md) for the full interface.

---

## Types & Structures

\`\`\`rust
${typesBlock}
\`\`\`

---

## Events

The contract emits events for key state changes:

- **TipSent** — Emitted when a tip is successfully sent
- **TipWithdrawn** — Emitted when a creator withdraws their tips
- **CreditScoreUpdated** — Emitted when a creator's credit score is recalculated
- **LeaderboardUpdated** — Emitted when leaderboard positions change

---

## Storage

The contract uses Soroban's persistent and temporary storage:

- **Persistent Storage** — Creator profiles, leaderboards, configuration (survives ledger resets)
- **Temporary Storage** — Tip records, session data (expires after TTL)

---

## Regenerating ABI Documentation

To regenerate the ABI and this reference after contract changes:

\`\`\`bash
bash scripts/generate-contract-spec.sh
npm run docs:contract-generate
\`\`\`

---

## Related Documentation

- [Contract Specification](./CONTRACT_SPEC.md) — Full contract design and behavior
- [API Reference](./API_REFERENCE.md) — Off-chain REST API
- [ADR-001: Soroban Choice](./adr/ADR-001-soroban-choice.md) — Why Soroban was chosen
- [Smart Contract Architecture](../ARCHITECTURE.md#1-smart-contract-layer-contracts)

---

**Note:** \`${note}\`
`;
}

async function generateContractDocs(): Promise<void> {
  console.log(
    checkMode
      ? 'Checking contract ABI documentation is up to date...'
      : 'Generating contract ABI documentation...',
  );

  const md = buildMarkdown();

  if (checkMode) {
    if (!fs.existsSync(outputFile)) {
      console.error(
        `✗ Contract ABI documentation is missing at ${outputFile}.\n` +
          `  Run "npm run docs:contract-generate" and commit the generated file.`,
      );
      process.exit(1);
    }

    const existing = fs.readFileSync(outputFile, 'utf-8');
    if (existing !== md) {
      console.error(
        `✗ Contract ABI documentation at ${outputFile} is out of date.\n` +
          `  Run "npm run docs:contract-generate" and commit the updated file.`,
      );
      process.exit(1);
    }

    console.log(`✓ Contract ABI documentation is up to date: ${outputFile}`);
    return;
  }

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, md, 'utf-8');
  console.log(`✓ Contract ABI documentation generated: ${outputFile}`);
}

generateContractDocs().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
