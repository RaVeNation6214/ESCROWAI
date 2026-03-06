import {
  Runner,
  EVMClient,
  HTTPClient,
  CronCapability,
  handler,
  consensusIdenticalAggregation,
  hexToBase64,
  type Runtime,
  type NodeRuntime,
  type CronPayload,
} from "@chainlink/cre-sdk"
import { z } from "zod"
import {
  encodeAbiParameters,
  parseAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  parseAbi,
} from "viem"

// ─── Config Schema ───────────────────────────────────────────────────────────
const configSchema = z.object({
  schedule: z.string(),
  escrowContractAddress: z.string(),
  geminiApiUrl: z.string(),
  geminiApiKey: z.string(),
  chainName: z.string(),
  gasLimit: z.string(),
})

type Config = z.infer<typeof configSchema>

// ─── Chain Selector for Sepolia ──────────────────────────────────────────────
// ethereum-testnet-sepolia chain selector
const SEPOLIA_CHAIN_SELECTOR = 16015286601757825753n

// ─── EscrowAI ABI fragments ──────────────────────────────────────────────────
const ESCROW_ABI = parseAbi([
  "function getPendingEscrow() external view returns (uint256 escrowId, string repoUrl, string criteria)",
])

// ─── Fetch pending escrow from contract ──────────────────────────────────────
function fetchPendingEscrow(
  nodeRuntime: NodeRuntime<Config>,
  config: Config
): { escrowId: bigint; repoUrl: string; criteria: string } | null {
  const evmClient = new EVMClient(SEPOLIA_CHAIN_SELECTOR)

  // Read the pending escrow details (returns (0,"","") if nothing pending)
  const getPendingData = encodeFunctionData({
    abi: ESCROW_ABI,
    functionName: "getPendingEscrow",
  })

  const pendingResult = evmClient
    .callContract(nodeRuntime as any, {
      call: {
        from: hexToBase64("0x0000000000000000000000000000000000000000"),
        to: hexToBase64(config.escrowContractAddress as `0x${string}`),
        data: hexToBase64(getPendingData),
      },
    })
    .result()

  // Response data is base64-encoded in CRE SDK
  const resultData = pendingResult.data as unknown as string
  if (!resultData) return null
  const hexData = `0x${Buffer.from(resultData, "base64").toString("hex")}` as `0x${string}`

  const decoded = decodeFunctionResult({
    abi: ESCROW_ABI,
    functionName: "getPendingEscrow",
    data: hexData,
  }) as [bigint, string, string]

  const [escrowId, repoUrl, criteria] = decoded

  if (escrowId === 0n || !repoUrl) {
    return null
  }

  return { escrowId, repoUrl, criteria }
}

// ─── Fetch GitHub repo data ───────────────────────────────────────────────────
function fetchGithubData(
  nodeRuntime: NodeRuntime<Config>,
  repoUrl: string
): { readme: string; description: string; language: string; stars: number; fileCount: number } {
  const httpClient = new HTTPClient()

  // Parse owner/repo from URL
  // Supports: https://github.com/owner/repo or github.com/owner/repo
  const match = repoUrl.match(/github\.com\/([^\/]+)\/([^\/\s?#]+)/)
  if (!match) {
    return {
      readme: "Could not parse GitHub URL",
      description: "",
      language: "unknown",
      stars: 0,
      fileCount: 0,
    }
  }

  const owner = match[1]
  const repo = match[2].replace(/\.git$/, "")

  // Fetch repo metadata
  const repoResponse = httpClient
    .sendRequest(nodeRuntime, {
      url: `https://api.github.com/repos/${owner}/${repo}`,
      method: "GET",
      headers: {
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "EscrowAI-CRE-Workflow/1.0",
      },
    })
    .result()

  let description = ""
  let language = "unknown"
  let stars = 0
  let fileCount = 0

  if (repoResponse.statusCode === 200) {
    try {
      const bodyStr = Buffer.from(repoResponse.body as unknown as string, "base64").toString("utf-8")
      const repoData = JSON.parse(bodyStr)
      description = repoData.description || ""
      language = repoData.language || "unknown"
      stars = repoData.stargazers_count || 0
    } catch (e) {
      description = "Could not parse repo metadata"
    }
  }

  // Fetch README (base64 encoded by GitHub API)
  const readmeResponse = httpClient
    .sendRequest(nodeRuntime, {
      url: `https://api.github.com/repos/${owner}/${repo}/readme`,
      method: "GET",
      headers: {
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "EscrowAI-CRE-Workflow/1.0",
      },
    })
    .result()

  let readme = "No README found"
  if (readmeResponse.statusCode === 200) {
    try {
      const bodyStr = Buffer.from(readmeResponse.body as unknown as string, "base64").toString("utf-8")
      const readmeData = JSON.parse(bodyStr)
      // Decode base64 README content (GitHub API encodes file content as base64)
      const encoded = readmeData.content?.replace(/\n/g, "") || ""
      readme = Buffer.from(encoded, "base64").toString("utf-8").slice(0, 500) // Limit size
    } catch (e) {
      readme = "Could not decode README"
    }
  }

  // Fetch file tree to count files
  const treeResponse = httpClient
    .sendRequest(nodeRuntime, {
      url: `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`,
      method: "GET",
      headers: {
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "EscrowAI-CRE-Workflow/1.0",
      },
    })
    .result()

  if (treeResponse.statusCode === 200) {
    try {
      const bodyStr = Buffer.from(treeResponse.body as unknown as string, "base64").toString("utf-8")
      const treeData = JSON.parse(bodyStr)
      fileCount = (treeData.tree || []).filter((f: any) => f.type === "blob").length
    } catch (e) {
      fileCount = 0
    }
  }

  return { readme, description, language, stars, fileCount }
}

// ─── Call Gemini AI for verdict ───────────────────────────────────────────────
function callGeminiForVerdict(
  nodeRuntime: NodeRuntime<Config>,
  config: Config,
  criteria: string,
  githubData: ReturnType<typeof fetchGithubData>,
  escrowId: bigint
): { passed: boolean; score: number; reasoning: string } {
  const httpClient = new HTTPClient()

  const systemPrompt = `Escrow arbitrator. Evaluate if a GitHub repo meets criteria. Reply ONLY valid JSON: {"passed":true/false,"score":0-100,"reasoning":"1 sentence"}. Score 70+ passes.`

  const userPrompt = `Escrow ID: ${escrowId.toString()}

ACCEPTANCE CRITERIA (what the client required):
${criteria}

SUBMITTED GITHUB REPO ANALYSIS:
- Description: ${githubData.description || "None provided"}
- Primary Language: ${githubData.language}
- Stars: ${githubData.stars}
- File Count: ${githubData.fileCount}

README CONTENT:
${githubData.readme}

Evaluate whether this submission meets the acceptance criteria. Respond with JSON only.`

  const geminiResponse = httpClient
    .sendRequest(nodeRuntime, {
      url: `${config.geminiApiUrl}?key=${config.geminiApiKey}`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: Buffer.from(JSON.stringify({
        contents: [
          { role: "user", parts: [{ text: systemPrompt + "\n\n" + userPrompt }] },
        ],
        generationConfig: {
          maxOutputTokens: 1024,
          temperature: 0.1,
        },
      })).toString("base64"),
    })
    .result()

  if (geminiResponse.statusCode !== 200) {
    const errBody = geminiResponse.body
      ? Buffer.from(geminiResponse.body as unknown as string, "base64").toString("utf-8")
      : "(no body)"
    return {
      passed: false,
      score: 0,
      reasoning: `AI evaluation failed: HTTP ${geminiResponse.statusCode}. Error: ${errBody.slice(0, 300)}`,
    }
  }

  try {
    const geminiBodyStr = Buffer.from(geminiResponse.body as unknown as string, "base64").toString("utf-8")
    const apiResponse = JSON.parse(geminiBodyStr)
    const content = apiResponse.candidates?.[0]?.content?.parts?.[0]?.text || ""

    // Strip any markdown code fences if present
    const cleaned = content.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
    const verdict = JSON.parse(cleaned)

    return {
      passed: Boolean(verdict.passed),
      score: Math.min(100, Math.max(0, Number(verdict.score) || 0)),
      reasoning: String(verdict.reasoning || "No reasoning provided").slice(0, 500),
    }
  } catch (e) {
    let rawPreview = "(unknown)"
    try {
      const raw = Buffer.from(geminiResponse.body as unknown as string, "base64").toString("utf-8")
      rawPreview = raw.slice(0, 400)
    } catch {}
    return {
      passed: false,
      score: 0,
      reasoning: `Parse error: ${rawPreview}`,
    }
  }
}

// ─── Main Workflow Callback ───────────────────────────────────────────────────
const onCronTrigger = (runtime: Runtime<Config>, _payload: CronPayload): string => {
  const config = runtime.config

  runtime.log("ESCROW.AI workflow started")
  runtime.log(`Checking contract: ${config.escrowContractAddress}`)

  // ── Step 1-3: Run off-chain operations in node mode with consensus ──
  const result = runtime
    .runInNodeMode(
      (nodeRuntime: NodeRuntime<Config>) => {
        // Step 1: Check for pending escrow
        const pendingEscrow = fetchPendingEscrow(nodeRuntime, config)

        if (!pendingEscrow) {
          return {
            hasPending: false,
            escrowId: 0n,
            repoUrl: "",
            criteria: "",
            passed: false,
            score: 0,
            reasoning: "No pending evaluation",
          }
        }

        const { escrowId, repoUrl, criteria } = pendingEscrow

        // Step 2: Fetch GitHub data
        const githubData = fetchGithubData(nodeRuntime, repoUrl)

        // Step 3: Get Gemini verdict
        const verdict = callGeminiForVerdict(
          nodeRuntime,
          config,
          criteria,
          githubData,
          escrowId
        )

        return {
          hasPending: true,
          escrowId,
          repoUrl,
          criteria,
          ...verdict,
        }
      },
      consensusIdenticalAggregation()
    )()
    .result()

  if (!result.hasPending) {
    runtime.log("No pending escrow evaluations. Workflow complete.")
    return "no-pending"
  }

  runtime.log(`Evaluating escrow #${result.escrowId.toString()}`)
  runtime.log(`Repo: ${result.repoUrl}`)
  runtime.log(`Score: ${result.score}/100 | Passed: ${result.passed}`)
  runtime.log(`Reasoning: ${result.reasoning}`)

  // ── Step 4: Encode report and write to contract ──
  const evmClient = new EVMClient(SEPOLIA_CHAIN_SELECTOR)

  // ABI-encode: (uint256 escrowId, bool passed, uint8 score, string reasoning)
  const encodedReport = encodeAbiParameters(
    parseAbiParameters("uint256, bool, uint8, string"),
    [result.escrowId, result.passed, result.score, result.reasoning]
  )

  // Generate DON-signed report
  const reportResponse = runtime
    .report({
      encodedPayload: hexToBase64(encodedReport),
      encoderName: "evm",
      signingAlgo: "ecdsa",
      hashingAlgo: "keccak256",
    })
    .result()

  // Submit to EscrowAI contract via Keystone Forwarder
  const writeResult = evmClient
    .writeReport(runtime, {
      receiver: config.escrowContractAddress,
      report: reportResponse,
      gasConfig: {
        gasLimit: config.gasLimit,
      },
    })
    .result()

  runtime.log(`On-chain write complete!`)
  runtime.log(`Transaction submitted. Escrow #${result.escrowId.toString()} resolved.`)
  runtime.log(`Funds sent to: ${result.passed ? "freelancer" : "client"}`)

  return `resolved-escrow-${result.escrowId.toString()}`
}

// ─── Workflow Init ────────────────────────────────────────────────────────────
function initWorkflow(config: Config) {
  const cron = new CronCapability()

  return [
    handler(
      cron.trigger({ schedule: config.schedule }),
      onCronTrigger
    ),
  ]
}

// ─── Entry Point ──────────────────────────────────────────────────────────────
export async function main() {
  const runner = await Runner.newRunner<Config>({ configSchema })
  await runner.run(initWorkflow)
}
