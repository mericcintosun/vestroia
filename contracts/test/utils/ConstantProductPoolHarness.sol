// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ConstantProductPool } from "../../src/market/ConstantProductPool.sol";

/// @notice Test-only pool that can move its accumulator close to 2^192, which would otherwise take
///         an astronomically long or extreme price history to reach.
contract ConstantProductPoolHarness is ConstantProductPool {
    constructor(address riskAsset_, address safeAsset_, uint16 feeBps_)
        ConstantProductPool(riskAsset_, safeAsset_, feeBps_)
    { }

    function harnessSetNewestCumulative(uint192 priceCumulative) external {
        _observations[(_observationsWritten - 1) % OBSERVATION_CAPACITY].priceCumulative = priceCumulative;
    }
}
