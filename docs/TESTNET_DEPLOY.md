# Testnet Deployment Runbook

This guide walks through deploying Stellar Tipz to the Stellar Testnet, including smart contract and frontend deployment.

## Prerequisites

### Required Tools

1. **Soroban CLI** - Install and configure for Stellar Testnet
   ```bash
   cargo install --locked soroban-cli
   ```

2. **Rust Toolchain** - Required to build Soroban contracts
   ```bash
   rustup target add wasm32-unknown-unknown
   ```

3. **Node.js** - For frontend builds (v18+)
   ```bash
   node --version  # Should be v18.0.0 or higher
   ```

4. **Stellar Testnet Account** - With enough XLM to cover deployment costs
   - Free account: Visit [Friendbot](https://friendbot.stellar.org) or run `./scripts/fund-account.sh <PUBLIC_KEY>`
   - Account details needed: Stellar public key (`G...`)

## Testnet Funding Workflow

Before deploying contracts or testing tipping flows locally against Testnet (or the local Quickstart chain), you need funded Stellar accounts for the deployer, creator, and tipper roles.

### 1. Create or Select a Testnet Account

#### Using Stellar CLI (recommended for deployments and CLI testing)

```bash
# Generate a new testnet keypair and fund it immediately via Friendbot
stellar keys generate tipz-dev --network testnet --fund

# Or generate without funding (fund separately below)
stellar keys generate tipz-tipper --network testnet

# List saved key aliases
stellar keys ls

# Print the G... public key for an alias
stellar keys address tipz-dev
```

> **Local Quickstart note:** When using `./scripts/dev-environment.sh up`, the script automatically creates and funds a checkout-scoped `tipz-dev` keypair inside `.dev/stellar` without modifying your global Stellar CLI configuration.

#### Using a Browser Wallet (Freighter, xBull, or Albedo)

1. Open your wallet extension (e.g., [Freighter](https://www.freighter.app/)).
2. Switch the active network to **Testnet** (**Settings → Network → Test Net**).
3. Create or select an account and copy its public key (starts with `G`).

### 2. Fund Accounts via Friendbot

Testnet Friendbot grants **10,000 test XLM** to a new account. You can fund any `G...` address using any of the methods below:

#### Option A: Repository helper script

```bash
./scripts/fund-account.sh <PUBLIC_KEY>
```

#### Option B: `curl` (Testnet Friendbot)

```bash
curl -s "https://friendbot.stellar.org?addr=<PUBLIC_KEY>"
```

#### Option C: Local Quickstart Friendbot (when running `./scripts/dev-environment.sh up`)

```bash
# Default local Horizon port is 8000 (override with TIPZ_STELLAR_PORT)
curl -fsS "http://localhost:${TIPZ_STELLAR_PORT:-8000}/friendbot?addr=<PUBLIC_KEY>"
```

#### Option D: Freighter / Stellar Lab UI

- **Freighter:** With **Testnet** selected, click **Fund with Friendbot** on an unfunded account.
- **Stellar Lab:** Open [laboratory.stellar.org](https://laboratory.stellar.org), choose **Testnet → Account Creator**, paste your public key, and submit.

#### Verify the Balance

```bash
# Query Horizon for account balances
curl -s "https://horizon-testnet.stellar.org/accounts/<PUBLIC_KEY>" | jq '.balances'

# Or via Stellar/Soroban CLI
stellar keys fund tipz-dev --network testnet   # idempotent check/fund if needed
```

> **Rate limits:** Public Friendbot enforces per-IP rate limits and only funds an account once. If you hit a rate limit, wait a few minutes and retry or create a fresh keypair.

### 3. Native XLM SAC and Custom Testnet Tokens

- **Native XLM (default):** Stellar Tipz interacts with native XLM through Stellar's built-in **Stellar Asset Contract (SAC)** (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`, configured via `NATIVE_TOKEN_ID` in `scripts/deploy-testnet.sh` and `scripts/dev-environment.sh`). Funding an account with XLM via Friendbot automatically makes XLM available to the SAC — no separate trustline is required.
- **Custom or whitelisted tokens (e.g., Testnet USDC):**
  1. Ensure the account holds enough XLM to cover the `0.5 XLM` subentry reserve for the new trustline (plus the `1 XLM` base reserve).
  2. Add a trustline to the asset issuer in Freighter (**Manage Assets → Add Asset**) or via Stellar Lab (`change_trust` operation).
  3. Acquire test tokens from the asset's testnet faucet or issuer account.
  4. Verify the token's SAC address is whitelisted on the Tipz contract by the admin; otherwise tipping with that token returns `Error(Contract, #32)` (`TokenNotAccepted`).

## Step-by-Step Deployment

### Step 1: Prepare Environment Variables

Create `.env.staging` in the `frontend-scaffold/` directory (copy from `.env.example`):

```bash
cd frontend-scaffold
cp .env.example .env.staging
```

Edit `.env.staging` with your testnet configuration:

```bash
# Soroban RPC endpoint - use Stellar's testnet RPC
VITE_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org

# Horizon API endpoint
VITE_HORIZON_URL=https://horizon-testnet.stellar.org

# Stellar testnet network passphrase
VITE_NETWORK_PASSPHRASE=Test SDF Network ; September 2015

# Will be filled after contract deployment
VITE_CONTRACT_ID=

# Stellar testnet
VITE_NETWORK=TESTNET

# Your deployment domain (for CORS and canonical URLs)
VITE_APP_URL=https://your-staging-domain.com

# Optional: Sentry DSN for error tracking
VITE_SENTRY_DSN=https://your-sentry-dsn@sentry.io/project-id
```

### Step 2: Compile the Smart Contract

From the project root:

```bash
cd contracts
cargo build --target wasm32-unknown-unknown --release
cd ..
```

**Expected Output:**
- WASM file generated at: `contracts/target/wasm32-unknown-unknown/release/tipz_contract.wasm`
- File size: Typically 200-300 KB (before optimization)

**Troubleshooting:**
- If build fails with "target not found": Run `rustup target add wasm32-unknown-unknown`
- Check Rust version: `rustc --version` (requires Rust 1.70+)

### Step 3: Deploy the Smart Contract

From the project root, run the deployment script:

```bash
./scripts/deploy-testnet.sh [KEY_NAME]
```

**Parameters:**
- `KEY_NAME` (optional): Soroban key alias for deployment (default: "tipz-deployer")

**Full deployment with build:**
```bash
./scripts/deploy-testnet.sh --build tipz-deployer
```

**Expected Output:**
```
=== Stellar Tipz — Testnet Deployment ===

Using Wasm: contracts/target/wasm32-unknown-unknown/release/tipz_contract.wasm
Deployer address: GXYZ...
Account funded.

Deploying to testnet...

=== Deployment Successful ===
Contract ID: CABC...DEFG (56-character contract ID)

Initializing contract...
Contract initialized with 2% fee.
Native token SAC: CDLZ...

=== Done ===
Save this in your frontend-scaffold/.env as:
  VITE_CONTRACT_ID=CABC...DEFG
```

**Save the Contract ID** - You'll need it in the next step.

**Troubleshooting:**
- "soroban CLI not found": Reinstall soroban-cli with `cargo install --locked soroban-cli`
- "Wasm file not found": Ensure contract was built in Step 2
- "Friendbot rate limit exceeded": Wait 5 minutes and retry, or fund manually via Stellar Lab

### Step 4: Update Frontend Environment

Update `.env.staging` with the Contract ID from Step 3:

```bash
VITE_CONTRACT_ID=CABC...DEFG
```

Also update `.env` for local development if needed:
```bash
cp frontend-scaffold/.env.staging frontend-scaffold/.env
```

### Step 5: Build the Frontend

From the project root:

```bash
cd frontend-scaffold
npm install  # Install dependencies if not already done
npm run build
```

**Expected Output:**
```
✓ 1234 modules transformed.
frontend.js   95.2 kB / 32.1 kB
styles.css    12.4 kB / 3.2 kB

Your application is ready to be deployed!
```

**Output location:** `frontend-scaffold/build/`

**Troubleshooting:**
- Environment variables not found: Verify `.env.staging` is in the `frontend-scaffold/` directory
- TypeScript errors: Run `npm run lint -- --fix` to auto-fix style issues

### Step 6: Deploy Frontend to Vercel (or Your Host)

#### Option A: Vercel Deployment (Recommended)

1. Install Vercel CLI:
   ```bash
   npm install -g vercel
   ```

2. Login and deploy:
   ```bash
   cd frontend-scaffold
   vercel --prod
   ```

3. Follow the Vercel CLI prompts to configure your project

#### Option B: Manual Deployment

1. Build the static files:
   ```bash
   cd frontend-scaffold
   npm run build
   ```

2. Deploy `build/` directory to your hosting service (AWS S3, Netlify, GitHub Pages, etc.)

3. Configure environment variables in your hosting platform's settings

### Step 7: Verify Deployment

Run the verification script to test the deployed application:

```bash
npx ts-node scripts/verify-deployment.ts
```

**Verification Checks:**
- [ ] Frontend loads successfully
- [ ] Environment variables are properly configured
- [ ] RPC endpoint is reachable
- [ ] Security headers are present
- [ ] Service Worker registers

**Expected Output:**
```
✓ Frontend loads
✓ API health
✓ Environment variables
✓ HTML content valid
✓ Security headers
All checks passed!
```

**Troubleshooting Verification Failures:**
- "Frontend returns status 404": Verify deployment URL and domain configuration
- "Environment variables missing": Check .env file in deployment environment
- "RPC endpoint unreachable": Verify VITE_SOROBAN_RPC_URL points to a reachable testnet RPC

### Step 8: Post-Deployment Validation

1. **Test the application manually:**
   - Visit your deployed URL
   - Create a test account
   - Send a small test tip
   - Verify transaction appears on-chain

2. **Check contract initialization:**
   ```bash
   soroban contract invoke \
     --id CABC...DEFG \
     --network testnet \
     -- \
     get_admin
   ```

3. **Monitor logs:**
   - Check Vercel or hosting platform logs for runtime errors
   - Monitor Sentry (if configured) for application errors

## Common Failure Modes and Fixes

### "VITE_CONTRACT_ID is required"
**Cause:** Contract ID not set in environment variables
**Fix:** 
1. Ensure contract deployed successfully in Step 3
2. Copy the Contract ID from deployment output
3. Add to `.env.staging`: `VITE_CONTRACT_ID=CABC...DEFG`
4. Rebuild frontend

### "Invalid contract address format"
**Cause:** Contract ID malformed or wrong address type
**Fix:**
- Verify Contract ID starts with 'C' and is 56 characters
- Don't use account addresses (start with 'G') or transaction hashes
- Copy directly from deployment script output

### "RPC endpoint unreachable"
**Cause:** Soroban RPC endpoint is down or network issues
**Fix:**
1. Test endpoint manually: `curl https://soroban-testnet.stellar.org`
2. Check Stellar status page: https://status.stellar.org
3. Use backup RPC if available
4. Wait a few minutes and retry

### "Insufficient funds for deployment"
**Cause:** Deployer account doesn't have enough XLM
**Fix:**
1. Fund the account via Friendbot: https://friendbot.stellar.org?addr=YOUR_ADDRESS
2. Verify funding: `soroban account balance --source DEPLOYER_KEY --network testnet`
3. Retry deployment

## Resetting Local and Testnet State

Use these procedures whenever you need a clean slate for local testing, after a contract redeployment, or when testing migrations and event indexing from scratch.

### 1. Reset Local PostgreSQL and Redis (Docker Compose)

Wipe the local development database and Redis volumes, then rebuild and re-seed:

```bash
# Stop containers and remove Postgres (tipz_pgdata) and Redis (tipz_redisdata) volumes
docker compose down -v

# Re-deploy local contract, run Prisma migrations, re-seed sample data, and start services
./scripts/dev-environment.sh up
```

To reset only the isolated **test** database and Redis containers (`postgres-test` on port `5433`, `redis-test` on port `6380`):

```bash
make backend-test-db-reset
# Equivalent: npm run test:db:reset --prefix backend
```

### 2. Reset the Local Stellar Quickstart Ledger

To discard the local Quickstart chain state, checkout-scoped keys, and generated `.dev/*.env` files:

```bash
./scripts/dev-environment.sh down
rm -rf .dev
docker compose down -v
./scripts/dev-environment.sh up
```

This generates a fresh local ledger, a new `tipz-dev` deployer keypair, a freshly initialized contract ID, and a freshly seeded database.

### 3. Reset the Backend Indexer Cursor

The Soroban event indexer stores its last processed ledger per event topic in the PostgreSQL `IndexerCursor` table (`topic`, `lastLedger`, `leaderEpoch`). If you redeploy the contract or want to replay events from an earlier ledger:

```bash
# Clear saved indexer cursors in the local Docker Postgres instance
docker compose exec -T postgres psql -U tipz -d tipz -c 'TRUNCATE TABLE "IndexerCursor";'

# Restart the indexer so it resumes from INDEXER_START_LEDGER
docker compose restart indexer
```

If you are running the backend outside Docker, run `TRUNCATE TABLE "IndexerCursor";` against your `DATABASE_URL`, set `INDEXER_START_LEDGER` in `backend/.env` to the deployment ledger, and restart `npm run indexer:dev --prefix backend` (or run `npm run indexer:backfill --prefix backend` to backfill a specific range).

### 4. Create Fresh Testnet Accounts or Clear CLI Keys

```bash
# List saved keys
stellar keys ls

# Remove an old key alias
stellar keys rm KEY_NAME

# Create and fund a brand-new testnet account
stellar keys generate tipz-fresh --network testnet --fund
```

### 5. Redeploy to a New Testnet Contract ID

Because Soroban contract instances are immutable in address once initialized, resetting on-chain testnet state means deploying a new contract instance:

1. Repeat Step 3 with a new or existing key name:
   ```bash
   ./scripts/deploy-testnet.sh --build new-deployment
   ```

2. Update environment variables with the new Contract ID:
   - `frontend-scaffold/.env` and `frontend-scaffold/.env.staging`: set `VITE_CONTRACT_ID=<NEW_CONTRACT_ID>`
   - `backend/.env`: set `CONTRACT_ID=<NEW_CONTRACT_ID>` and update `INDEXER_START_LEDGER` to the current testnet ledger

3. Clear the indexer cursor (step 3 above) so the backend does not mix events from the old contract with the new one.

4. Rebuild and redeploy the frontend (Steps 5–6).

## Performance Considerations

- **Contract size:** Keep under 350 KB to avoid deployment issues
- **Bundle size:** Target < 200 KB gzipped (check with `npm run build`)
- **RPC calls:** Batch operations where possible to reduce transaction count
- **Fee configuration:** Currently set to 2% in contract initialization

## Monitoring and Debugging

### View Recent Transactions:

```bash
# Check account transactions on testnet
soroban account show DEPLOYER_ADDRESS --network testnet
```

### Contract Balance:

```bash
soroban contract invoke \
  --id CABC...DEFG \
  --source DEPLOYER_KEY \
  --network testnet \
  -- \
  get_balance \
  --user USER_ADDRESS
```

### Enable Debug Logging:

Set environment variable before build:
```bash
VITE_DEBUG=true npm run build
```

## Additional Resources

- [Stellar Testnet Documentation](https://developers.stellar.org/networks/testnet-public)
- [Soroban Documentation](https://soroban.stellar.org)
- [Vercel Deployment Guide](https://vercel.com/docs/deployments/overview)
- [Stellar Lab - Testnet Explorer](https://laboratory.stellar.org)

## Support

For deployment issues:
1. Check this runbook for known failure modes
2. Review CI/CD logs in `.github/workflows/deploy-testnet.yml`
3. Check Stellar Discord: https://discord.gg/stellardev
4. Create an issue with deployment logs and contract ID


## On-chain artifact verification (issue #1366)

The deploy workflow now runs `scripts/verify-contract-deployment.sh` **before** persisting the deployed ID. The check compares the SHA-256 of the exact optimized WASM file to the on-chain contract hash and calls `get_version` to require version 4. A mismatch fails the deployment job. To verify an existing deployment manually:

```bash
bash scripts/verify-contract-deployment.sh "$CONTRACT_ID" \
  contracts/target/wasm32-unknown-unknown/release/tipz_contract.optimized.wasm \
  testnet 4
```

Successful CI deployment writes the public `deployments/testnet.json` manifest with the on-chain contract ID, WASM hash, source commit and interface version; the optional `TESTNET_DEPLOYER_PUBLIC_KEY` variable identifies the deployment operator. Do not commit private deployer seeds, environment files, or unverified addresses. The manifest only becomes available after a real verified deployment, not by inventing a placeholder contract address. In production, the backend checks `CONTRACT_ID` and `EXPECTED_CONTRACT_VERSION` before starting its listener, and rejects an incompatible on-chain version. The manifest records the latest ledger observed at verification time (`verifiedAtLedger`), **not** the exact ledger in which the deployment transaction executed.
