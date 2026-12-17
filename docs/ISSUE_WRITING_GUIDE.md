# Issue Writing Guide

> How to write clear, actionable, well-scoped GitHub issues for **Stellar Tipz** — covering templates, expected structure, label taxonomy, and effort sizing.

---

## Before Opening an Issue

1. **Search existing issues and pull requests first** to avoid duplicates.
2. **Never report security vulnerabilities in a public issue.** Follow [`SECURITY.md`](../SECURITY.md) and submit a private report via [GitHub Private Security Advisories](https://github.com/Akanimoh12/Stellar-Tipz/security/advisories/new).
3. **Questions or open-ended ideas?** Start a thread in [GitHub Discussions](https://github.com/Akanimoh12/Stellar-Tipz/discussions) rather than opening a task issue.
4. **Always use an issue template.** Blank issues are disabled in [`.github/ISSUE_TEMPLATE/config.yml`](../.github/ISSUE_TEMPLATE/config.yml) so every issue captures the context maintainers and contributors need.

---

## Available Issue Templates

All templates live in [`.github/ISSUE_TEMPLATE/`](../.github/ISSUE_TEMPLATE/):

| Template | File | Title Prefix | Default Labels | When to Use |
|----------|------|--------------|----------------|-------------|
| **Bug Report** | [`bug_report.yml`](../.github/ISSUE_TEMPLATE/bug_report.yml) | `[BUG]: ` | `bug` | Unexpected behavior, UI glitches, API errors, or contract panics |
| **Feature Request** | [`feature_request.yml`](../.github/ISSUE_TEMPLATE/feature_request.yml) | `[FEATURE]: ` | `enhancement` | Proposing a new user-facing capability or architectural improvement |
| **Frontend Task** | [`frontend_task.md`](../.github/ISSUE_TEMPLATE/frontend_task.md) | `[FRONTEND] ` | `frontend`, `good first issue` | Scoped React UI, accessibility, styling, or user-flow implementation work |
| **Backend Task** | [`backend_task.md`](../.github/ISSUE_TEMPLATE/backend_task.md) | `[BACKEND] ` | `backend`, `good first issue` | Scoped REST API, indexer, background jobs, or WebSocket realtime work |
| **Contract Task** | [`contract_task.md`](../.github/ISSUE_TEMPLATE/contract_task.md) | `[CONTRACT] ` | `contract`, `good first issue` | Scoped Soroban/Rust smart contract implementation or testing work |

---

## Expected Issue Format & Structure

A strong issue lets any contributor pick it up and deliver a clean PR without guesswork.

### 1. Title
- Keep the template prefix (`[BUG]:`, `[FEATURE]:`, `[FRONTEND]`, `[BACKEND]`, `[CONTRACT]`).
- State the concrete outcome in imperative form (under ~75 characters).
  - Good: `[BACKEND] Add contract event decoding tests for the indexer`
  - Vague: `Indexer tests`

### 2. Context & Problem Statement
- Explain **what** is happening (or missing) and **why** it matters to users, creators, or operators.
- Reference related ADRs, docs, or prior issues when relevant.

### 3. Scope
- List the exact **files, modules, or contract functions** expected to change (e.g. `frontend-scaffold/src/features/tipping/TipPage.tsx`, `backend/src/indexer/sorobanClient.ts`, `contracts/tipz/src/...`).
- Explicitly note anything **out of scope** to keep pull requests focused and reviewable.

### 4. Reproduction Steps (Bug Reports)
- Provide minimal, numbered steps to reproduce.
- Include **Expected Behavior** vs. **Actual Behavior**.
- Specify **Affected Component**, **Network Environment** (`Testnet`, `Mainnet`, `Local Sandbox`), **Browser / OS**, and **Connected Wallet** (`Freighter`, `xBull`, `Albedo`) where applicable.
- Attach screenshots, console errors, or contract panic traces.

### 5. Acceptance Criteria
- Use a markdown checklist (`- [ ] ...`) of **verifiable, testable** conditions.
- Include required validation checks for the touched layer:
  - **Frontend**: `npm run typecheck`, `npm run lint`, `npm test` (plus accessibility or visual regression checks when UI changes).
  - **Backend**: `npm run typecheck`, `npm run lint`, `npm test` (plus migration/OpenAPI checks when schemas or routes change).
  - **Smart Contract**: `cargo fmt -- --check`, `cargo clippy -- -D warnings`, `cargo test`.

---

## Label Taxonomy

Apply labels from each relevant category so issues can be triaged, filtered, and scheduled accurately.

### Priority & Triage
| Label | Meaning |
|-------|---------|
| `priority:critical` | Outage, data loss, or broken core tipping/withdrawal flow — fix immediately |
| `priority:high` | Significant user impact, security hardening, or release blocker |
| `priority:medium` | Important improvement or non-blocking bug scheduled for an upcoming wave |
| `priority:low` | Nice-to-have polish, minor refactor, or deferred enhancement |
| `blocker` | Blocks another issue, release, or deployment until resolved |

### Area & Stack
| Label | Meaning |
|-------|---------|
| `frontend` / `area:frontend` | React app under `frontend-scaffold/` (UI, routing, hooks, a11y, visual tests) |
| `backend` / `area:backend` | Express API, Prisma, jobs, and realtime under `backend/` |
| `smart-contract` / `contract` / `area:contract` | Soroban Rust contract under `contracts/tipz/` |
| `area:indexer` | On-chain event polling, decoding, reorg handling, and projections |
| `area:ci-cd` | GitHub Actions workflows, build pipelines, and automation |
| `area:docs` / `documentation` | Guides, specs, ADRs, runbooks, and contributor documentation |
| `area:security` | Security controls, SAST, dependency audits, or key/wallet safety |

### Kind & Safety
| Label | Meaning |
|-------|---------|
| `bug` | Confirmed defect or regression |
| `enhancement` | New feature or improvement to existing functionality |
| `funds-safety` | Touches on-chain transfers, fees, refunds, withdrawals, or balances — requires extra review scrutiny |
| `testing` | Unit, integration, contract, mutation, or visual regression tests |
| `accessibility` | WCAG / keyboard / screen-reader improvements or fixes |
| `performance` | Bundle size, query latency, gas/WASM size, or caching improvements |

### Contributor & Program Labels
| Label | Meaning |
|-------|---------|
| `Stellar Wave` | Scoped issue participating in the Stellar Wave contributor program |
| `good first issue` | Self-contained task suitable for first-time contributors |
| `help wanted` | Open for community pickup |
| `visual-baselines:update` | Maintainer-applied PR label that triggers [`.github/workflows/visual-baselines.yml`](../.github/workflows/visual-baselines.yml) to regenerate Playwright screenshots |

---

## Effort Sizing

Every scoped task issue should carry an effort label so contributors can pick work that fits their available time and maintainers can balance waves.

| Label | Estimated Effort | Characteristics | Concrete Examples |
|-------|------------------|-----------------|-------------------|
| `effort:S` | **~1–3 hours** | Isolated change in 1–3 files; clear acceptance criteria; minimal cross-module coordination | Add a contributor guide doc; fix a broken link or contrast issue; add unit tests for a single helper or validation rule |
| `effort:M` | **~Half day (3–6 hours)** | Single vertical slice or moderate feature touching a few files plus unit/integration tests | Add shareable tip link query-param prefill + QR builder controls + tests; add Soroban XDR contract event decoding fixtures and unit tests; add dark-mode key-page screenshots to visual regression |
| `effort:L` | **~1–2 days** | Cross-cutting change across multiple modules or layers (e.g. contract + indexer + frontend), or complex stateful logic | Implement a new Soroban contract feature with event emission, backend projection, API endpoint, and UI flow; redesign authentication or caching architecture |

> **Tip:** If an issue looks larger than `effort:L` (> 2 days), split it into a tracking parent issue and 2–4 smaller `effort:S` or `effort:M` child issues (for example: contract change → indexer/API support → frontend UI).

---

## Example of a Well-Written Issue

```markdown
Title: [FRONTEND] Add a shareable tip link with preset amount

## Task Description
Creators want to share direct links (e.g. `/@alice?amount=10&message=Coffee`)
that prefill the tip amount and message on the tipping page.

## Scope
**File(s) to modify**:
- `frontend-scaffold/src/features/tipping/tipLink.ts` (new helper)
- `frontend-scaffold/src/features/tipping/TipPage.tsx`
- `frontend-scaffold/src/features/profile/TipQRCode.tsx`

## Requirements
- [ ] Parse and validate `amount` and `message` query parameters on `TipPage`
- [ ] Ignore invalid/negative/over-precision amounts and truncate overlong messages
- [ ] Add a helper and UI control to build and copy a preset tip link

## Acceptance Criteria
- [ ] Opening `/@alice?amount=10&message=Thanks` prefills 10 XLM and "Thanks"
- [ ] Unit tests cover URL building, parsing, and sanitization edge cases
- [ ] `npm run typecheck`, `npm run lint`, and `npm test` pass
```

Labels: `frontend`, `enhancement`, `priority:medium`, `effort:M`

---

## Related Documentation

- [Contributing Guide](CONTRIBUTING.md)
- [Backend Contributing Guide](BACKEND_CONTRIBUTING.md)
- [Frontend Architecture Guide](FRONTEND_GUIDE.md)
- [Security Policy](../SECURITY.md)
