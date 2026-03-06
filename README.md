# ESCROW.AI
### Autonomous AI-Mediated Escrow on Chainlink CRE

> The first escrow system where AI evaluates deliverables and smart contracts
> enforce payment — autonomously, transparently, and on-chain.

**Built for Chainlink Convergence Hackathon 2026**
Tracks: CRE & AI · Autonomous Agents · DeFi & Tokenization

---

## How It Works

1. **Client** calls `createEscrow()` with:
   - Freelancer's wallet address
   - Plain-English acceptance criteria (e.g. "Build a REST API with 3 endpoints and documentation")
   - Deposits Sepolia ETH as bounty

2. **Freelancer** calls `submitWork()` with their GitHub repo URL
   - This emits `WorkSubmitted` event on Sepolia

3. **CRE Workflow** triggers autonomously (every 2 minutes via cron):
   - Fetches GitHub repo contents (README, metadata, file count) via public GitHub API
   - Reads acceptance criteria directly from the smart contract via EVMClient
   - Calls Gemini 2.0 Flash to evaluate whether the repo meets criteria
   - Gets structured verdict: `{ passed, score, reasoning }`
   - Writes DON-signed report back to `EscrowAI.sol` via Chainlink Keystone Forwarder

4. **Contract** receives CRE report:
   - If `passed: true` → transfers ETH to freelancer
   - If `passed: false` → returns ETH to client
   - Stores AI reasoning permanently on-chain forever

---

## Why CRE Is Essential

CRE's DON consensus is what makes the AI verdict trustworthy enough to control money.
Without it, you'd have a centralized AI that could be manipulated or fail silently.
With CRE, every node independently evaluates and reaches consensus — the result is
cryptographically signed and verifiable on-chain.

---

## Project Structure

```
escrow-ai/
├── contracts/
│   ├── EscrowAI.sol          # Main escrow + CRE receiver contract
│   ├── ReceiverTemplate.sol  # CRE receiver base
│   └── IReceiver.sol         # CRE receiver interface
├── escrow-ai-workflow/       # CRE workflow directory
│   ├── main.ts               # The CRE workflow logic
│   ├── package.json
│   ├── tsconfig.json
│   ├── config.staging.json   # Fill contract address after deploy
│   └── workflow.yaml         # CRE project config
├── scripts/
│   ├── deploy.ts             # Hardhat deploy script
│   ├── createEscrow.ts       # Demo: create a test escrow
│   └── submitWork.ts         # Demo: submit work as freelancer
├── hardhat.config.ts
├── package.json
└── .env.example
```

---

## Prerequisites

- **Node.js 18+** — [nodejs.org](https://nodejs.org)
- **Bun** — `curl -fsSL https://bun.sh/install | bash` (Windows: use the MSI installer from bun.sh)
- **CRE CLI** — `npm install -g @chainlink/cre-cli`
- **MetaMask** with a Sepolia wallet
- **Sepolia ETH** — Free from [sepoliafaucet.com](https://sepoliafaucet.com)
- **Gemini API Key (free)** — [aistudio.google.com](https://aistudio.google.com)
- **CRE Account** — [cre.chain.link](https://cre.chain.link)

---

## Full Setup & Run Instructions

### Step 0: Install global prerequisites

```bash
# Install CRE CLI
npm install -g @chainlink/cre-cli

# Install Bun (macOS/Linux)
curl -fsSL https://bun.sh/install | bash

# Windows: download installer from https://bun.sh

# Create CRE account and login
cre login
```

### Step 1: Install root dependencies

```bash
cd escrow-ai
cp .env.example .env
npm install
```

Then edit `.env` and fill in:
- `PRIVATE_KEY` — your MetaMask wallet private key (export from MetaMask → Account Details → Export Private Key)
- `GEMINI_API_KEY` — from [aistudio.google.com](https://aistudio.google.com) (free tier available)

Fund your wallet with Sepolia ETH from [sepoliafaucet.com](https://sepoliafaucet.com).

### Step 2: Compile contracts

```bash
npm run compile
```

You should see `Compiled 3 Solidity files successfully`.

### Step 3: Deploy the contract

```bash
# Deploy with mock forwarder (your deployer address acts as forwarder)
# This lets you test the full flow locally before going to production CRE
npm run deploy:mock
```

You'll see output like:
```
EscrowAI deployed to: 0xAbC123...
```

Now update two files with that address:

**`.env`:**
```
CONTRACT_ADDRESS=0xAbC123...
```

**`escrow-ai-workflow/config.staging.json`:**
```json
{
  "escrowContractAddress": "0xAbC123..."
}
```

### Step 4: Create a test escrow

```bash
npm run create-escrow
```

This creates an escrow locking 0.01 Sepolia ETH with acceptance criteria that Claude will evaluate.
Note the **Escrow ID** printed (usually `1`).

### Step 5: Submit work (as the freelancer)

```bash
ESCROW_ID=1 REPO_URL=https://github.com/smartcontractkit/cre-sdk-typescript npm run submit-work
```

This emits the `WorkSubmitted` event that the CRE workflow monitors.

### Step 6: Install workflow dependencies

```bash
cd escrow-ai-workflow
bun install
cd ..
```

### Step 7: Set your Gemini API key as a CRE secret

```bash
cd escrow-ai-workflow
cre secrets set GEMINI_API_KEY --value YOUR_GEMINI_API_KEY_HERE --target staging-settings
cd ..
```

### Step 8: Run the CRE simulation (this is the magic!)

```bash
cre workflow simulate escrow-ai-workflow --target staging-settings --broadcast
```

Watch the terminal output:

```
ESCROW.AI workflow started
Checking contract: 0xAbC123...
Evaluating escrow #1
Repo: https://github.com/smartcontractkit/cre-sdk-typescript
Score: 92/100 | Passed: true
Reasoning: The repository contains a comprehensive README documenting
the CRE TypeScript SDK, multiple source files demonstrating real
implementation, and clear evidence of a production-grade codebase.
On-chain write complete!
Funds sent to: freelancer
```

### Step 9: Verify on Etherscan

Go to `https://sepolia.etherscan.io/address/YOUR_CONTRACT#events` and look for:
- `EscrowResolved` event with `passed=true`, the score, and AI reasoning stored permanently on-chain
- The ETH transfer to the freelancer

---

## Architecture Diagram

```
[Client] createEscrow(freelancer, criteria) + 0.01 ETH
  |
  v
EscrowAI.sol (Sepolia)
  |
[Freelancer] submitWork(escrowId, repoUrl)
  |
  v
WorkSubmitted event emitted
  |
  v
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CRE WORKFLOW (Cron trigger every 2 min)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  1. EVMClient  → read pending escrow from contract
  2. HTTPClient → GitHub API (no auth needed)
       GET /repos/{owner}/{repo}
       GET /repos/{owner}/{repo}/readme
       GET /repos/{owner}/{repo}/git/trees/HEAD
  3. HTTPClient → Anthropic API (Claude claude-sonnet-4-6)
       Evaluate criteria vs. repo contents
       Returns { passed, score, reasoning }
  4. runtime.report() → DON consensus across nodes
  5. EVMClient.writeReport() → Keystone Forwarder → EscrowAI.onReport()
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  |
  v
EscrowAI._processReport() receives signed verdict
  |
  +-- if passed: ETH → freelancer
  +-- if failed: ETH → client
  |
  v
AI reasoning stored on-chain permanently
```

---

## Contract Addresses (Sepolia)

| Contract | Address |
|----------|---------|
| EscrowAI | TBD after deployment |
| Keystone Forwarder | `0x2AF616FBF4Ca97B3a1bA7484B4ef7A5Ecd48c9b3` |

---

## Production Deployment (vs Simulation)

For production CRE deployment (real DON consensus, not simulation):

1. Deploy with the real forwarder (not mock):
   ```bash
   npm run deploy
   ```

2. Register your workflow with Chainlink CRE at [cre.chain.link](https://cre.chain.link)

3. The workflow will run on the DON automatically every 2 minutes

---

## Key Technical Notes

- **No `console.log` in workflow** — use `runtime.log()` only
- **No `async/await` in callbacks** — use `.result()` pattern
- **HTTP calls go in `runInNodeMode`** — EVM writes in top-level runtime
- **`encodeAbiParameters` from viem** — NOT ethers.js
- **`hexToBase64` from cre-sdk** — for report encoding
- **Gemini API key injected via CRE secrets** — never hardcoded
- **`consensusIdenticalAggregation()`** — correct for complex object returns
- **Bun is required** for CRE workflow (not npm/node alone)

---

## Track Eligibility (Chainlink Convergence Hackathon 2026)

| Track | Prize | Why Eligible |
|-------|-------|--------------|
| CRE & AI | $17,000 | AI (Claude) + CRE orchestration is the entire product |
| Autonomous Agents | $5,000 | Agent autonomously earns/pays money without human intervention |
| Top 10 Projects | $15,000 pool | Novel use case, real product potential |

**Total potential: $22,000+**
