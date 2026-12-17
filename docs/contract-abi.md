# Contract ABI Reference

> Auto-generated from the Soroban contract specification (`contracts/abi/tipz_contract.spec.json`).
> Do not edit manually — regenerate with `npm run docs:contract-generate`.

## Overview

The Stellar Tipz smart contract provides on-chain custody, credit scoring, leaderboards, and withdrawal logic for the tipping platform.

### Contract Details

- **Name:** tipz_contract
- **Language:** Rust (WebAssembly)
- **Location:** `contracts/tipz/`
- **Source:** `generated from contracts/target/wasm32-unknown-unknown/release/tipz_contract.wasm`
- **Generator:** `scripts/generate-contract-spec.sh`

---

## Entry Points

Entry points are the public functions that external callers (the backend or frontend) can invoke on the contract.

### Public Functions

```rust
// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect
```

The contract exposes entry points via the Soroban contract ABI. See the [Contract Specification](./CONTRACT_SPEC.md) for the full interface.

---

## Types & Structures

```rust
// Populated when contracts/abi/tipz_contract.spec.json is generated via stellar contract inspect
```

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

```bash
bash scripts/generate-contract-spec.sh
npm run docs:contract-generate
```

---

## Related Documentation

- [Contract Specification](./CONTRACT_SPEC.md) — Full contract design and behavior
- [API Reference](./API_REFERENCE.md) — Off-chain REST API
- [ADR-001: Soroban Choice](./adr/ADR-001-soroban-choice.md) — Why Soroban was chosen
- [Smart Contract Architecture](../ARCHITECTURE.md#1-smart-contract-layer-contracts)

---

**Note:** `Run scripts/generate-contract-spec.sh after contract interface changes to refresh this machine-readable ABI artifact.`
