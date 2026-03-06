import { ethers } from "hardhat"

async function main() {
  const [, freelancer] = await ethers.getSigners()
  const signer = freelancer || (await ethers.getSigners())[0]

  const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS || ""
  const ESCROW_ID = process.env.ESCROW_ID || "1"

  // A real public GitHub repo that will pass the criteria
  // This repo has a README, source code, and description
  const REPO_URL = process.env.REPO_URL || "https://github.com/smartcontractkit/cre-sdk-typescript"

  if (!CONTRACT_ADDRESS) throw new Error("Set CONTRACT_ADDRESS env var")

  const EscrowAI = await ethers.getContractFactory("EscrowAI")
  const escrow = EscrowAI.attach(CONTRACT_ADDRESS)

  console.log("Submitting work...")
  console.log("Escrow ID:", ESCROW_ID)
  console.log("Repo URL:", REPO_URL)
  console.log("Freelancer:", signer.address)

  const tx = await (escrow.connect(signer) as any).submitWork(ESCROW_ID, REPO_URL)
  const receipt = await tx.wait()

  console.log("\nWork submitted!")
  console.log("TX:", receipt.hash)
  console.log("\nWorkSubmitted event emitted - CRE workflow will trigger on next cron run")
  console.log("Watch for EscrowResolved event on Etherscan:")
  console.log(`  https://sepolia.etherscan.io/address/${CONTRACT_ADDRESS}#events`)
}

main().catch(console.error)
