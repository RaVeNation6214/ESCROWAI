// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {ReceiverTemplate} from "./ReceiverTemplate.sol";

/**
 * @title EscrowAI
 * @notice Autonomous AI-mediated escrow powered by Chainlink CRE
 * @dev Client creates escrow with acceptance criteria + GitHub repo.
 * Freelancer submits work. CRE workflow evaluates via Claude AI.
 * Contract releases funds based on AI verdict secured by DON consensus.
 */
contract EscrowAI is ReceiverTemplate {
    // ─── Enums ──────────────────────────────────────────────────────────────
    enum EscrowState { PENDING, SUBMITTED, RESOLVED, REFUNDED }

    // ─── Structs ─────────────────────────────────────────────────────────────
    struct Escrow {
        uint256 id;
        address client;
        address freelancer;
        uint256 amount;       // in wei
        string criteria;      // plain-English acceptance criteria
        string repoUrl;       // GitHub repo URL submitted by freelancer
        EscrowState state;
        bool passed;
        string aiReasoning;   // AI verdict stored permanently on-chain
        uint8 aiScore;        // 0-100 score from Claude
        uint256 createdAt;
        uint256 resolvedAt;
    }

    // ─── State ───────────────────────────────────────────────────────────────
    uint256 public escrowCount;
    mapping(uint256 => Escrow) public escrows;

    // Track which escrow is currently pending CRE evaluation
    // In production you'd have a queue; for demo single pending is fine
    uint256 public pendingEscrowId;
    bool public hasPendingEvaluation;

    // ─── Events ──────────────────────────────────────────────────────────────
    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed client,
        address indexed freelancer,
        uint256 amount,
        string criteria
    );

    event WorkSubmitted(
        uint256 indexed escrowId,
        string repoUrl,
        string criteria,
        address freelancer
    );

    event EscrowResolved(
        uint256 indexed escrowId,
        bool passed,
        uint8 score,
        string reasoning,
        address recipient,
        uint256 amount
    );

    // ─── Errors ──────────────────────────────────────────────────────────────
    error NotFreelancer();
    error NotClient();
    error WrongState(EscrowState current, EscrowState required);
    error InsufficientFunds();
    error TransferFailed();
    error EscrowNotFound();

    // ─── Constructor ─────────────────────────────────────────────────────────
    // Sepolia Keystone Forwarder: 0x2AF616FBF4Ca97B3a1bA7484B4ef7A5Ecd48c9b3
    // For simulation/testing use MockForwarder address (deployer address)
    constructor(address forwarderAddress) ReceiverTemplate(forwarderAddress) {}

    // ─── Client Functions ────────────────────────────────────────────────────

    /**
     * @notice Create a new escrow. Client deposits ETH as bounty.
     * @param freelancer Address of the freelancer expected to do the work
     * @param criteria Plain-English description of what constitutes successful delivery
     */
    function createEscrow(
        address freelancer,
        string calldata criteria
    ) external payable returns (uint256 escrowId) {
        if (msg.value == 0) revert InsufficientFunds();

        escrowCount++;
        escrowId = escrowCount;

        escrows[escrowId] = Escrow({
            id: escrowId,
            client: msg.sender,
            freelancer: freelancer,
            amount: msg.value,
            criteria: criteria,
            repoUrl: "",
            state: EscrowState.PENDING,
            passed: false,
            aiReasoning: "",
            aiScore: 0,
            createdAt: block.timestamp,
            resolvedAt: 0
        });

        emit EscrowCreated(escrowId, msg.sender, freelancer, msg.value, criteria);
    }

    // ─── Freelancer Functions ────────────────────────────────────────────────

    /**
     * @notice Freelancer submits their GitHub repo for AI evaluation.
     * @dev Emits WorkSubmitted event which triggers the CRE EVM Log workflow.
     * @param escrowId The escrow to submit work for
     * @param repoUrl Full GitHub repo URL e.g. "https://github.com/owner/repo"
     */
    function submitWork(uint256 escrowId, string calldata repoUrl) external {
        Escrow storage escrow = escrows[escrowId];
        if (escrow.id == 0) revert EscrowNotFound();
        if (escrow.freelancer != msg.sender) revert NotFreelancer();
        if (escrow.state != EscrowState.PENDING)
            revert WrongState(escrow.state, EscrowState.PENDING);

        escrow.state = EscrowState.SUBMITTED;
        escrow.repoUrl = repoUrl;

        pendingEscrowId = escrowId;
        hasPendingEvaluation = true;

        // This event triggers the CRE EVM Log workflow
        emit WorkSubmitted(escrowId, repoUrl, escrow.criteria, msg.sender);
    }

    // ─── CRE Receiver ────────────────────────────────────────────────────────

    /**
     * @notice Called by Chainlink Keystone Forwarder with AI verdict from CRE workflow.
     * @dev Decodes (uint256 escrowId, bool passed, uint8 score, string reasoning)
     * and releases or refunds funds accordingly.
     */
    function _processReport(bytes calldata, bytes calldata report) internal override {
        // Decode the ABI-encoded report from the CRE workflow
        (uint256 escrowId, bool passed, uint8 score, string memory reasoning) =
            abi.decode(report, (uint256, bool, uint8, string));

        Escrow storage escrow = escrows[escrowId];
        if (escrow.id == 0) revert EscrowNotFound();
        if (escrow.state != EscrowState.SUBMITTED)
            revert WrongState(escrow.state, EscrowState.SUBMITTED);

        // Store verdict permanently on-chain
        escrow.passed = passed;
        escrow.aiScore = score;
        escrow.aiReasoning = reasoning;
        escrow.resolvedAt = block.timestamp;
        escrow.state = EscrowState.RESOLVED;
        hasPendingEvaluation = false;

        address recipient;
        if (passed) {
            recipient = escrow.freelancer;
        } else {
            recipient = escrow.client;
        }

        uint256 amount = escrow.amount;
        escrow.amount = 0; // Reentrancy guard

        emit EscrowResolved(escrowId, passed, score, reasoning, recipient, amount);

        (bool success, ) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();
    }

    // ─── View Functions ───────────────────────────────────────────────────────

    function getEscrow(uint256 escrowId) external view returns (Escrow memory) {
        return escrows[escrowId];
    }

    function getPendingEscrow() external view returns (uint256, string memory, string memory) {
        if (!hasPendingEvaluation) return (0, "", "");
        Escrow storage e = escrows[pendingEscrowId];
        return (pendingEscrowId, e.repoUrl, e.criteria);
    }
}
