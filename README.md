# Stellar Tipz 💫

> **Empowering creators through decentralized, instant, and fair tipping on Stellar Blockchain**

[![Built with Scaffold Stellar](https://img.shields.io/badge/Built%20with-Scaffold%20Stellar-7B3FF2?style=flat-square&logo=stellar)](https://github.com/stellar/scaffold-soroban)
[![Stellar](https://img.shields.io/badge/Stellar-Testnet-09B3AF?style=flat-square&logo=stellar)](https://stellar.org)
[![Soroban](https://img.shields.io/badge/Soroban-Smart%20Contracts-blueviolet?style=flat-square)](https://soroban.stellar.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)
[![codecov](https://codecov.io/gh/Akanimoh12/Stellar-Tipz/branch/main/graph/badge.svg)](https://codecov.io/gh/Akanimoh12/Stellar-Tipz)

---

## 🎯 What is Stellar Tipz?

**Stellar Tipz** is a next-generation Web3 tipping platform that revolutionizes how creators receive support from their audience. Built on Stellar's high-performance blockchain with Soroban smart contracts, Tipz combines lightning-fast transactions, minimal fees, and a unique credit score system to create the most creator-friendly tipping experience in the industry.

### 🌟 The Problem We're Solving

The current creator economy is broken:
- **Traditional platforms** charge 30-50% in fees
- **Payment delays** of 7-30 days are standard
- **Geographic restrictions** exclude millions of creators
- **No transparency** in how credibility is calculated
- **Complex processes** requiring multiple tools and platforms

### ✨ Our Solution

Tipz delivers:
- ⚡ **Instant settlements** in 3-5 seconds (not weeks)
- 💰 **Only 2% withdrawal fee** (95% savings vs traditional platforms)
- 🌍 **Global by default** - no geographic restrictions
- 🏆 **Transparent credit scores** based on X (Twitter) metrics
- 🎨 **Beautiful brutalist UI** - fast, accessible, memorable
- 🔗 **Simple URLs** - `tipz.app/@username` for easy sharing
- 🔒 **Fully on-chain** - complete transparency and security

---

## 🚀 Key Features

### For Creators

| Feature | Benefit |
|---------|---------|
| **Instant XLM Tips** | Receive tips in seconds, not weeks |
| **2% Withdrawal Fee** | Keep 98% of earnings (vs 50-70% on traditional platforms) |
| **Credit Score System** | Build reputation based on X followers, posts, and engagement |
| **Personal Dashboard** | Track earnings, tips, and leaderboard position in real-time |
| **IPFS Profile Images** | Decentralized storage for your brand |
| **Share to X Integration** | One-click sharing to grow your audience |

### For Tippers

| Feature | Benefit |
|---------|---------|
| **Simple @username URLs** | Just visit `tipz.app/@creator` to tip |
| **Transparent Fees** | See exactly where your money goes |
| **Credit Score Visibility** | Support creators with proven track records |
| **Optional Messages** | Add personal notes with your tips |
| **Instant Confirmation** | 3-5 second transaction finality |
| **Leaderboard Recognition** | Get recognized as a top supporter |

---

## 🏆 Credit Score System

Our unique credit score algorithm provides transparent creator credibility. For complete documentation including the formula, weights, examples, and update mechanisms, see [docs/CREDIT_SCORE.md](docs/CREDIT_SCORE.md).

**Quick Overview:**
- Score range: **0–100**
![Docs CI](https://github.com/Akanimoh12/Stellar-Tipz/actions/workflows/docs-ci.yml/badge.svg)
- Base score: **40** (all new creators start at Silver tier)
- Components: Tip volume (20%), X metrics (30%), Account age (10%), Streak bonus (max 10 pts)
- Maximum score: **100** (Diamond tier)

### Scoring Tiers

| Tier | Score Range | Badge | Description |
|------|-------------|-------|-------------|
| 🥉 **Bronze** | 20-39 | Entry Level | Below base (not achievable via normal registration) |
| 🥈 **Silver** | 40-59 | Established | Default for all newly registered creators |
| 🥇 **Gold** | 60-79 | Proven | Growing tips, X presence, or account age |
| 💎 **Diamond** | 80-100 | Elite | Strong across all components |

**Why Credit Scores Matter:**
- Helps tippers discover quality creators
- Rewards genuine engagement over vanity metrics
- Fully transparent and verifiable on-chain
- Updates automatically as creators grow

---

## 🏗️ Technical Architecture

### System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Client Layer"]
        FE["Frontend Web App<br/>React 18 · TypeScript · Vite<br/>(port 3000)"]
        WALLET["Stellar Wallets<br/>Freighter · xBull · Albedo<br/>(Local TX Signing)"]
    end

    subgraph Backend["Off-Chain Backend (Node.js 20 · TypeScript)"]
        API["Backend REST & Realtime API<br/>Express · Socket.IO · JWT<br/>(port 4000 /api/v1)"]
        INDEXER["Soroban Event Indexer<br/>Ledger Polling · Leader Fencing"]
        JOBS["Background Workers<br/>BullMQ (Credit Scores · Notifications · Webhooks)"]
        PG[("PostgreSQL 16<br/>Prisma ORM · IndexerCursor<br/>(port 5432)")]
        REDIS[("Redis 7<br/>Cache · BullMQ · Socket.IO Adapter<br/>(port 6379)")]
    end

    subgraph Stellar["Stellar Blockchain Layer"]
        RPC["Soroban RPC & Horizon<br/>(Local :8000 / Testnet / Mainnet)"]
        CONTRACT["Tipz Smart Contract<br/>Soroban (Rust / Wasm)<br/>Profiles · Tips · Withdrawals · Scores"]
    end

    %% Tip / Contract Write Path
    FE -->|"1. Request signature (XDR)"| WALLET
    WALLET -->|"2. Signed XDR"| FE
    FE -->|"3. Simulate & submit signed TX"| RPC
    RPC -->|"4. Execute contract call"| CONTRACT

    %% Event Indexing Read Path
    CONTRACT -.->|"5. Emit events (TipSent, TipWithdrawn, ...)"| RPC
    INDEXER -->|"6. Poll contract events"| RPC
    INDEXER -->|"7. Persist indexed state & cursor"| PG
    INDEXER -->|"8. Publish realtime events & enqueue jobs"| REDIS

    %% API, Workers & Realtime Path
    FE <-->|"REST API & WebSocket (Socket.IO)"| API
    API <-->|"Queries & transactions"| PG
    API <-->|"Cache & realtime pub/sub"| REDIS
    JOBS <-->|"Consume queues"| REDIS
    JOBS <-->|"Update scores & notifications"| PG
```

### Component Interactions

| Component | Location | Role & Interactions |
|---|---|---|
| **Frontend** | `frontend-scaffold/` | React 18 + Vite SPA. Connects to **Freighter**, **xBull**, or **Albedo** via `@creit.tech/stellar-wallets-kit` for local signing, submits signed Soroban transactions directly to **Soroban RPC**, and reads indexed profiles, leaderboards, and live notifications from the **Backend API** over REST and Socket.IO. |
| **Backend API & Jobs** | `backend/src/server.ts`, `backend/src/jobs/` | Express REST API (`/api/v1`) and Socket.IO realtime server backed by **PostgreSQL** (via Prisma) and **Redis**. BullMQ background workers process credit score recalculations, notifications, and outgoing webhooks. |
| **Soroban Event Indexer** | `backend/src/indexer/` | Continuously polls **Soroban RPC** for Tipz contract events, tracks progress in PostgreSQL (`IndexerCursor`) with leader fencing, updates indexed tip/profile/leaderboard tables, and broadcasts realtime updates via **Redis** to connected clients. |
| **Soroban Smart Contract** | `contracts/tipz/` | Rust/Wasm contract on Stellar (`tipz_contract.wasm`) that serves as the on-chain source of truth for creator profiles, XLM/SAC tips, 2% withdrawal fees, refunds, and contract events. |

> For directory layout, module boundaries, transactional guarantees, and design decisions, see [ARCHITECTURE.md](./ARCHITECTURE.md).

### Blockchain Layer
- **Network**: Stellar Testnet (launching on Mainnet Q1 2026)
- **Smart Contracts**: Soroban (Rust)
- **Transaction Speed**: 3-5 seconds
- **Transaction Cost**: ~$0.0000001 per transaction
- **Wallet**: Freighter wallet integration

### Smart Contract Functions

```rust
// Core contract operations
register_profile()  // Register as a creator
send_tip()          // Send XLM tip to creator
withdraw_tips()     // Withdraw earnings (2% fee)
get_profile()       // Query creator profile
get_leaderboard()   // Fetch top creators
calculate_score()   // Compute credit score
```

### Frontend Stack
- **Framework**: React 18 + TypeScript
- **Build Tool**: Webpack 5 (via Scaffold Stellar)
- **Styling**: TailwindCSS with brutalist design system
- **State Management**: Zustand + React Query
- **Routing**: React Router v6
- **Animations**: Framer Motion
- **Icons**: Lucide React

### Infrastructure
- **Storage**: IPFS via Web3.Storage
- **Social Integration**: X (Twitter) API
- **Development**: Scaffold Stellar framework
- **Deployment**: Vercel (frontend) + Stellar (contracts)

---

## 💼 Business Model

### Revenue Streams

**Primary: 2% Withdrawal Fee**
- Creators pay 2% when withdrawing tips
- Example: $1,000 withdrawal = $20 platform fee
- 95% cheaper than traditional platforms (30-50% fees)

**Future Revenue (Post-MVP):**
- 💎 Premium creator badges ($10/month)
- 🚀 Sponsored leaderboard placements
- 📊 Advanced analytics dashboard
- 🔌 API access for integrations
- 🎨 Custom profile themes

### Unit Economics

| Metric | Month 1 | Month 6 | Month 12 |
|--------|---------|---------|----------|
| Creators | 50 | 1,000 | 10,000 |
| Avg Tips/Creator | $100 | $500 | $500 |
| Platform Revenue | $100 | $10,000 | $100,000 |

---

## 🗺️ Roadmap

### ✅ Q4 2025 - MVP Development (Current)
- [x] Smart contract architecture designed
- [x] Frontend design system created
- [x] Scaffold Stellar integration
- [ ] Testnet deployment
- [ ] Beta testing with 50 creators
- [ ] Hackathon submission

### 🚧 Q1 2026 - Mainnet Launch
- [ ] Stellar Mainnet deployment
- [ ] Security audit completion
- [ ] Mobile-responsive PWA
- [ ] Multi-token support (USDC, AQUA)
- [ ] Target: 1,000 active creators

### 🎯 Q2 2026 - Feature Expansion
- [ ] Recurring tips/subscriptions
- [ ] Creator badges & achievements
- [ ] Advanced analytics dashboard
- [ ] Email notifications
- [ ] Target: 10,000 active creators

### 🚀 Q3 2026 - Platform Scaling
- [ ] Mobile apps (iOS/Android)
- [ ] Browser extension
- [ ] Public API launch
- [ ] Multi-blockchain support
- [ ] Target: 50,000 active creators

---

## 🎨 Design Philosophy

**Brutalist Minimalism**: Bold, honest, and unapologetically functional.

### Visual Identity
- **Colors**: Pure black (#000000) and white (#FFFFFF)
- **Typography**: Space Grotesk / Inter (bold, clean sans-serif)
- **Borders**: Bold 2-3px black strokes
- **Shadows**: 4-6px offset black shadows for depth
- **Layout**: Grid-based, perfectly aligned
- **Icons**: Sharp, line-based (Lucide)

### UX Principles
1. **Speed First**: Every action completes in <5 seconds
2. **Transparency**: All fees and processes visible
3. **Accessibility**: WCAG AA compliant
4. **Mobile-First**: Optimized for phones
5. **Progressive Enhancement**: Works without JavaScript

---

## 📈 Development Status

**Phase**: MVP Development (Pre-Launch)  
**Target**: Scaffold Stellar Hackathon Submission Q4 2025

### Completed ✅
- Smart contract architecture & data models
- Frontend design system (brutalist black/white)
- Scaffold Stellar integration
- Development environment setup
- Credit score algorithm design
- Complete technical documentation

### In Progress 🚧
- Soroban smart contract implementation (Rust)
- React component library (atoms → organisms)
- Freighter wallet integration
- IPFS storage configuration
- X (Twitter) API integration
- Testnet deployment preparation

### Immediate Next Steps (30 Days)
1. Deploy Tipz contract to Stellar Testnet
2. Build & test core UI components
3. Integrate wallet + IPFS + X API
4. Onboard 50 beta creators
5. Process first 1,000 test tips
6. Submit hackathon entry

**Current Sprint**: Smart Contract Development (Week 1 of 5)

---

## 🎨 Design Philosophy

**Brutalist Minimalism** - Bold, honest, and unapologetically functional.

- **Colors**: Pure black (#000000) and white (#FFFFFF)
- **Typography**: Space Grotesk / Inter (bold, clean sans-serif)
- **Borders**: Bold 2-3px black strokes everywhere
- **Shadows**: 4-6px offset black shadows for depth
- **Layout**: Grid-based, perfectly aligned
- **Icons**: Sharp, line-based (Lucide React)

---

## 🛠️ Tech Stack

### Smart Contracts
- **Soroban** (Rust) - Stellar's smart contract platform
- **Stellar SDK** - Blockchain interactions
- **3-5 second finality** - Lightning-fast transactions
- **~$0.0000001 cost** - Virtually free

### Frontend
- **React 18** + **Webpack** (Scaffold Stellar)
- **TypeScript** - Type-safe development
- **TailwindCSS** - Utility-first styling
- **Zustand** - Lightweight state management
- **React Query** - Data fetching & caching
- **Framer Motion** - Smooth animations

### Infrastructure
- **IPFS** (Web3.Storage) - Decentralized image storage
- **Freighter Wallet** - Stellar wallet integration
- **X (Twitter) API** - Social metrics integration
- **Scaffold Stellar** - Development framework
- **Vercel** - Frontend deployment

---

## 🎯 Core Features

### For Creators
✅ Connect wallet & link X account  
✅ Automatic credit score calculation  
✅ Personal profile page (`tipz.app/@username`)  
✅ Real-time earnings dashboard  
✅ Instant tip notifications  
✅ Withdraw anytime (2% fee)  
✅ Share to X with one click  

### For Supporters
✅ Simple @username URLs for tipping  
✅ See creator credit scores  
✅ Optional messages with tips  
✅ 3-5 second confirmations  
✅ Transparent fee structure  
✅ Leaderboard recognition  

---

## 🚀 Quick Start

### Prerequisites
```bash
Node.js 20+
Rust & Cargo
Stellar CLI
Freighter Wallet extension
Docker & Docker Compose (optional, for containerized dev)
```

### Installation

#### Option A: Local development
```bash
# Clone repository
git clone https://github.com/yourusername/stellar-tipz.git
cd stellar-tipz

# Install dependencies
npm install

# Start development server
npm run dev
```

### Monorepo task commands

Use the root Makefile for consistent task names across the frontend, backend,
and Soroban contracts. Aggregate commands cover every component; prefixed
commands such as `make backend-test` target one component.

```bash
make setup       # Install root, backend, and frontend dependencies
make dev         # Start the full local development environment
make build       # Build contracts, backend, and frontend
make test        # Run all three test suites
make lint        # Run contract, backend, and frontend linters
make typecheck   # Build contract Wasm before checking backend and frontend types

make contracts-test
make backend-test
make frontend-test
```

Build and type-check results are cached by tracked and untracked source files
under `.cache/task-runner/`. `make clean` removes build products and this cache.
Tests and linters always run so their results reflect the current environment.

#### Option B: Docker development environment
```bash
# Start the local chain, deploy and initialize the contract, migrate and seed
# PostgreSQL, then start the API, indexer, jobs, and frontend.
./scripts/dev-environment.sh up

# View logs
./scripts/dev-environment.sh logs

# Stop services; database volumes are preserved.
./scripts/dev-environment.sh down
```

### Deploy Contract (Testnet)
```bash
# Build contract
cd contracts/tipz
cargo build --target wasm32-unknown-unknown --release

# Deploy to Stellar Testnet
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/tipz.wasm \
  --source-account tipz-dev \
  --network testnet
```

## 🏆 Competitive Advantage

### vs. Traditional Platforms
| Metric | Traditional | Stellar Tipz |
|--------|-------------|--------------|
| Fees | 30-50% | **2%** (95% savings) |
| Settlement | 7-30 days | **3-5 seconds** (10,000x faster) |
| Access | Regional | **Global** |
| Transparency | Hidden | **On-chain** |

### vs. Web3 Platforms
| Metric | Other Web3 | Stellar Tipz |
|--------|------------|--------------|
| Speed | 15+ seconds | **3-5 seconds** |
| Cost | $1-50 gas | **<$0.001** |
| UX | Complex wallets | **Simple @username** |

**Our Moat**: First-mover on Stellar + Unique credit score IP + X integration

---

## 📊 Market & Vision

**Creator Economy**: $104B market, 50M+ creators, 20% YoY growth  
**Digital Tipping**: $10B+ market, 100M+ active tippers  
**Stellar Ecosystem**: 7M+ accounts, rapidly growing Soroban adoption

**Our Vision**: Become the default tipping layer for creators on Stellar, processing millions of tips monthly with 98% going directly to creators.

---

## 🔐 Security & Trust

**Smart Contract**:
- ✅ Reentrancy protection
- ✅ Input validation on all functions
- ✅ Access control & permissions
- ✅ Safe math (overflow protection)
- 🔜 Third-party audit post-MVP

**Platform**:
- ✅ No private keys stored
- ✅ Local wallet signing only
- ✅ HTTPS encrypted
- ✅ Rate limiting
- ✅ 100% on-chain transparency

---

## 🤝 Contributing

Currently in active hackathon development. Contributions welcome post-MVP launch!

**Ways to Help Now**:
- Star the repo ⭐
- Join as beta tester (link coming soon)
- Share feedback & ideas
- Report bugs via GitHub Issues

## 📄 License

MIT License - Free to use, modify, and distribute with attribution.

## 🔗 Links

- 🌐 **Website**: tipz.app (launching soon)
- 🐙 **GitHub**: github.com/yourusername/stellar-tipz
- 🐦 **Twitter**: [@TipzApp](https://twitter.com/TipzApp)
- 📧 **Email**: hello@tipz.app

**Built on**: [Stellar](https://stellar.org) | [Soroban](https://soroban.stellar.org) | [Scaffold Stellar](https://github.com/stellar/scaffold-soroban)

---

## 👥 Team

**Founder & Developer**: Akan Nigeria  
[![GitHub](https://img.shields.io/badge/GitHub-akan__nigeria-181717?style=flat-square&logo=github)](https://github.com/akan_nigeria)

**Support**: Stellar Foundation · Scaffold Stellar Program · Stellar Community

---

## 🙏 Acknowledgments

Thanks to Stellar Foundation, Scaffold Stellar team, Soroban developers, and the entire Stellar community for making this possible.

---

<div align="center">

## 💫 Stellar Tipz

**Empowering Creators, One Tip at a Time**

Built with ❤️ for the Scaffold Stellar Hackathon

**Status**: 🚧 In Active Development  
**Target Launch**: Q4 2025 (Testnet) | Q1 2026 (Mainnet)

[Documentation](./docs/SETUP.md) • [Twitter](https://twitter.com/TipzApp) • [GitHub](https://github.com/yourusername/stellar-tipz)

---

**Hackathon Submission**: Scaffold Stellar Hackathon 2025  
**Project Started**: November 10, 2025

⚡ **Powered by Stellar** | 🪐 **Built with Soroban** | 🛠️ **Made with Scaffold Stellar**

</div>

## Troubleshooting

For common errors and their solutions, see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md). For every smart contract error code with its cause and remedy, see [docs/contract-errors.md](docs/contract-errors.md).


