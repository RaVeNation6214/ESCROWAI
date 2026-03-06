// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import {IReceiver} from "./IReceiver.sol";

/**
 * @title ReceiverTemplate
 * @notice Base contract for receiving CRE workflow reports via Chainlink Keystone Forwarder
 * @dev Inherit this contract and implement _processReport() with your business logic
 */
abstract contract ReceiverTemplate is IReceiver {
    address public immutable i_forwarder;

    // Optional security: restrict to specific workflow
    bytes32 public allowedWorkflowId;
    bool public workflowIdRestricted;

    error OnlyForwarder();
    error WorkflowNotAllowed();

    constructor(address forwarderAddress) {
        i_forwarder = forwarderAddress;
    }

    modifier onlyForwarder() {
        if (msg.sender != i_forwarder) revert OnlyForwarder();
        _;
    }

    function onReport(bytes calldata metadata, bytes calldata report)
        external
        override
        onlyForwarder
    {
        _processReport(metadata, report);
    }

    function _processReport(bytes calldata metadata, bytes calldata report) internal virtual;
}
