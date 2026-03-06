import { ethers } from "hardhat"

async function main() {
  const [deployer] = await ethers.getSigners()
  console.log("Deploying with:", deployer.address)
  console.log("Balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH")

  // Sepolia Keystone Forwarder address
  // For local simulation testing, use a MockForwarder or deployer address
  const SEPOLIA_FORWARDER = "0x2AF616FBF4Ca97B3a1bA7484B4ef7A5Ecd48c9b3"

  // For simulation testing (so you can call onReport directly), use deployer address
  // Change to SEPOLIA_FORWARDER for production CRE deployment
  const forwarderAddress = process.env.USE_MOCK_FORWARDER === "true"
    ? deployer.address // allows direct testing
    : SEPOLIA_FORWARDER

  console.log("Using forwarder:", forwarderAddress)

  const EscrowAI = await ethers.getContractFactory("EscrowAI")
  const escrow = await EscrowAI.deploy(forwarderAddress)
  await escrow.waitForDeployment()

  const address = await escrow.getAddress()
  console.log("\nEscrowAI deployed to:", address)
  console.log("\nUpdate config.staging.json:")
  console.log(`  "escrowContractAddress": "${address}"`)
  console.log("\nSepolia Etherscan:")
  console.log(`  https://sepolia.etherscan.io/address/${address}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
