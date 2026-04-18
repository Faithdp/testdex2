// SPDX-License-Identifier: MIT
pragma solidity ^0.8.22;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./Pool.sol";

/**
 * @title Factory
 * @dev DEX factory for creating and managing liquidity pools
 * Supports creation of token pair pools with customizable fees
 */
contract Factory is Ownable {
    struct PoolInfo {
        address token0;
        address token1;
        bool isStable;
        address poolAddress;
        uint256 fee;
    }

    mapping(bytes32 => address) public pools;
    mapping(address => PoolInfo[]) public poolsByCreator;

    address[] public allPools;
    uint256 public defaultFee = 25;

    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant DEFAULT_FEE = 25;

    event PoolCreated(
        address indexed token0,
        address indexed token1,
        address indexed poolAddress,
        bool isStable,
        uint256 poolCount
    );

    event FeeUpdated(uint256 newFee);

    /// @notice Create factory with owner
    constructor() Ownable(msg.sender) {}

    /// @notice Get pool key hash from token pair and pool type
    /// @param token0 First token address
    /// @param token1 Second token address
    /// @param isStable Whether pool is stable or volatile
    /// @return Pool key as keccak256 hash
    function getPoolKey(
        address token0,
        address token1,
        bool isStable
    ) public pure returns (bytes32) {
        require(token0 != token1, "Identical tokens");
        if (token0 > token1) (token0, token1) = (token1, token0);
        return keccak256(abi.encodePacked(token0, token1, isStable));
    }

    /// @notice Get pool address for a token pair
    /// @param token0 First token address
    /// @param token1 Second token address
    /// @param isStable Whether pool is stable or volatile
    /// @return Pool address (address(0) if not exists)
    function getPool(
        address token0,
        address token1,
        bool isStable
    ) public view returns (address) {
        bytes32 key = getPoolKey(token0, token1, isStable);
        return pools[key];
    }

    /// @notice Set default pool fee (owner only)
    /// @param newFee New fee in basis points
    function setFee(uint256 newFee) public onlyOwner {
        require(newFee < BPS_DENOMINATOR, "Invalid fee");
        defaultFee = newFee;
        emit FeeUpdated(newFee);
    }

    /// @notice Get total number of pools
    /// @return Total pool count
    function allPoolsLength() public view returns (uint256) {
        return allPools.length;
    }

    /// @notice Create a new pool for token pair
    /// @param token0_ First token address
    /// @param token1_ Second token address
    /// @param isStable Whether pool should be stable or volatile
    /// @param fee Trading fee in basis points
    /// @return Pool address
    function createPool(
        address token0_,
        address token1_,
        bool isStable,
        uint256 fee  
    ) public returns (address) {
        bytes32 key = getPoolKey(token0_, token1_, isStable);
        require(pools[key] == address(0), "Pool exists");

        // Deploy Pool contract with parameters
        Pool pool = new Pool(token0_, token1_, fee, address(this));
        pools[key] = address(pool);
        poolsByCreator[msg.sender].push(PoolInfo({
            token0: token0_,
            token1: token1_,
            isStable: isStable,
            poolAddress: address(pool),
            fee: fee
        }));
        allPools.push(address(pool));

        emit PoolCreated(token0_, token1_, address(pool), isStable, allPools.length);

        return address(pool);
    }
}
