import { ethers } from "hardhat"

async function main() {
  const [client, freelancer] = await ethers.getSigners()

  const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS || ""
  if (!CONTRACT_ADDRESS) throw new Error("Set CONTRACT_ADDRESS env var")

  const EscrowAI = await ethers.getContractFactory("EscrowAI")
  const escrow = EscrowAI.attach(CONTRACT_ADDRESS)

  // Demo criteria - Claude will evaluate whether the submitted repo meets these
  const criteria = `A GitHub repository that contains:
1. A README.md file explaining the project
2. At least one source code file (any language)
3. A clear description of what the project does
4. Evidence of actual implementation (not just placeholder files)`

  // The freelancer will submit a real public GitHub repo
  // For demo, we create an escrow pointing to a repo we'll submit
  const amount = ethers.parseEther("0.0005") // 0.0005 Sepolia ETH

  console.log("Creating escrow...")
  console.log("Client:", client.address)
  console.log("Freelancer:", freelancer?.address || "use second account")
  console.log("Amount:", ethers.formatEther(amount), "ETH")
  console.log("Criteria:", criteria)

  const tx = await (escrow.connect(client) as any).createEscrow(
    freelancer?.address || client.address, // use same account for demo if no second account
    criteria,
    { value: amount }
  )

  const receipt = await tx.wait()
  console.log("\nEscrow created!")
  console.log("TX:", receipt.hash)
  console.log("Gas used:", receipt.gasUsed.toString())

  // Get escrow ID from event
  const event = receipt.logs.find((log: any) => {
    try {
      const parsed = (escrow.interface as any).parseLog(log)
      return parsed?.name === "EscrowCreated"
    } catch { return false }
  })

  if (event) {
    const parsed = (escrow.interface as any).parseLog(event)
    console.log("Escrow ID:", parsed.args.escrowId.toString())
    console.log("\nNext step: run submitWork.ts with ESCROW_ID=" + parsed.args.escrowId.toString())
  }
}

main().catch(console.error)
