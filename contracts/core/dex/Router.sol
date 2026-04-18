// SPDX-License-Identifier: MIT
pragma solidity ^0.8.22;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title IFactory
 * @dev Interface for DEX factory contract
 */
interface IFactory {
    /// @notice Get pool address for a token pair
    /// @param tokenA First token address
    /// @param tokenB Second token address
    /// @param isStable Whether pool is stable or volatile
    /// @return Pool address (address(0) if not exists)
    function getPool(address tokenA, address tokenB, bool isStable) external view returns (address);
    
    /// @notice Create a new pool for token pair
    function createPool(address tokenA, address tokenB, bool isStable, uint256 fee) external returns (address);
}

/**
 * @title IPool
 * @dev Interface for liquidity pool contract
 */
interface IPool {
    /// @notice Add liquidity to pool
    function addLiquidity(uint256 amount0, uint256 amount1, address to) external returns (uint256 shares);
    
    /// @notice Swap tokens in pool
    function swap(uint256 amountIn, address tokenIn, address to, uint256 minAmountOut) external returns (uint256 amountOut);
    
    /// @notice Get output amount for given input
    function getAmountOut(uint256 amountIn, address tokenIn) external view returns (uint256);
    
    /// @notice Get token0 address
    function token0() external view returns (address);
    
    /// @notice Get token1 address
    function token1() external view returns (address);
}

/**
 * @title Router
 * @dev DEX router for adding liquidity and executing swaps with safety checks
 * Includes reentrancy protection and deadline enforcement
 */
contract Router is ReentrancyGuard, Pausable, Ownable {
    address public factory;

    // MEV Protection Parameters
    uint256 public maxSlippagePercent = 50; // Maximum 50% slippage allowed
    uint256 public maxGasPrice = 500 gwei; // Maximum gas price to prevent gas wars
    uint256 public minDelayBlocks = 1; // Minimum blocks between user operations
    uint256 public maxTradeSizePercent = 10; // Maximum trade size as % of pool reserves

    // User operation tracking for MEV protection
    mapping(address => uint256) public lastOperationBlock;
    mapping(address => uint256) public userTradeCount;

    event AddLiquidity(address indexed user, address indexed pool, uint256 amountA, uint256 amountB, uint256 shares);
    event Swap(address indexed user, address indexed pool, address tokenIn, uint256 amountIn, address tokenOut, uint256 amountOut);
    event MEVProtectionTriggered(address indexed user, string reason);

    /// @notice Initialize router with factory address
    /// @param _factory Address of the factory contract
    constructor(address _factory) Ownable(msg.sender) {
        factory = _factory;
    }

    /// @notice Ensure deadline has not passed
    /// @param deadline Block timestamp deadline
    modifier ensure(uint256 deadline) {
        require(deadline >= block.timestamp, "Router: EXPIRED");
        _;
    }

    /// @notice Protect against gas price manipulation attacks
    modifier gasPriceLimit() {
        require(tx.gasprice <= maxGasPrice, "Router: Gas price too high");
        _;
    }

    /// @notice Prevent rapid successive operations from same user
    modifier rateLimit() {
        require(block.number > lastOperationBlock[msg.sender] + minDelayBlocks, "Router: Rate limit exceeded");
        lastOperationBlock[msg.sender] = block.number;
        _;
    }

    // Enhanced safe transfer functions for better token compatibility
    
    /// @notice Safe transfer tokens from user to router
    /// @param token Token contract address
    /// @param from Source address (user)
    /// @param to Recipient address (router)
    /// @param value Amount to transfer
    function _safeTransferFrom(IERC20 token, address from, address to, uint256 value) internal {
        (bool success, bytes memory data) = address(token).call(abi.encodeWithSelector(0x23b872dd, from, to, value));
        require(success, "Router: transferFrom call failed");
        
        if (data.length > 0) {
            if (data.length == 32) {
                bool returned = abi.decode(data, (bool));
                require(returned, "Router: transferFrom returned false");
            }
        }
    }

    /// @notice Safe transfer tokens from router to pool
    /// @param token Token contract address
    /// @param to Recipient address (pool)
    /// @param value Amount to transfer
    function _safeTransfer(IERC20 token, address to, uint256 value) internal {
        (bool success, bytes memory data) = address(token).call(abi.encodeWithSelector(0xa9059cbb, to, value));
        require(success, "Router: transfer call failed");
        
        if (data.length > 0) {
            if (data.length == 32) {
                bool returned = abi.decode(data, (bool));
                require(returned, "Router: transfer returned false");
            }
        }
    }

    // Pull-to-router then forward-to-pool addLiquidity
    /// @notice Add liquidity to a pool
    /// @param tokenA First token address
    /// @param tokenB Second token address
    /// @param isStable Whether pool is stable (true) or volatile (false)
    /// @param amountADesired Desired amount of tokenA
    /// @param amountBDesired Desired amount of tokenB
    /// @param to Recipient of LP tokens
    /// @param deadline Block timestamp deadline for transaction
    /// @return shares Amount of LP tokens minted
    function addLiquidity(
        address tokenA,
        address tokenB,
        bool isStable,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256,
        uint256,
        address to,
        uint256 deadline
    ) external nonReentrant whenNotPaused ensure(deadline) gasPriceLimit() rateLimit() returns (uint256 shares) {
        address pool = IFactory(factory).getPool(tokenA, tokenB, isStable);
        if (pool == address(0)) {
            pool = IFactory(factory).createPool(tokenA, tokenB, isStable, 25);
        }

        // pull tokens to router then forward to pool with enhanced safety
        _safeTransferFrom(IERC20(tokenA), msg.sender, address(this), amountADesired);
        _safeTransferFrom(IERC20(tokenB), msg.sender, address(this), amountBDesired);

        _safeTransfer(IERC20(tokenA), pool, amountADesired);
        _safeTransfer(IERC20(tokenB), pool, amountBDesired);

        // call pool to mint shares (pool expects funds to be present)
        shares = IPool(pool).addLiquidity(amountADesired, amountBDesired, to);

        emit AddLiquidity(msg.sender, pool, amountADesired, amountBDesired, shares);
    }

    // single-hop swap only
    /// @notice Swap tokens (single-hop only)
    /// @param amountIn Amount of input tokens
    /// @param amountOutMin Minimum acceptable output amount (slippage protection)
    /// @param path Array of token addresses [tokenIn, tokenOut]
    /// @param to Recipient of output tokens
    /// @param deadline Block timestamp deadline for transaction
    /// @return amounts Array of amounts [amountIn, amountOut]
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external nonReentrant whenNotPaused ensure(deadline) gasPriceLimit() rateLimit() returns (uint256[] memory amounts) {
        require(path.length == 2, "Router: only single-hop supported");
        address input = path[0];
        address output = path[1];
        address pool = IFactory(factory).getPool(input, output, false);
        require(pool != address(0), "Router: POOL_NOT_FOUND");

        // Gas optimization: Cache storage variables
        uint256 cachedMaxTradeSizePercent = maxTradeSizePercent;
        uint256 cachedMaxSlippagePercent = maxSlippagePercent;

        // Apply trade size limit with gas optimization
        IPool poolContract = IPool(pool);
        address token0 = poolContract.token0();
        address token1 = poolContract.token1();
        uint256 reserveIn;
        unchecked {
            reserveIn = (input == token0) ?
                IERC20(token0).balanceOf(pool) :
                IERC20(token1).balanceOf(pool);
        }
        require(amountIn * 100 <= reserveIn * cachedMaxTradeSizePercent, "Router: Trade size too large");

        amounts = new uint256[](2);
        amounts[0] = amountIn;

        // Optimized transfers: single call per token
        IERC20 inputToken = IERC20(input);
        _safeTransferFrom(inputToken, msg.sender, address(this), amountIn);
        _safeTransfer(inputToken, pool, amountIn);

        // Calculate expected output
        uint256 expectedOut = IPool(pool).getAmountOut(amountIn, input);
        require(expectedOut > 0, "Router: ZERO_AMOUNT_OUT");

        // Gas-optimized slippage protection
        uint256 minAcceptableOut;
        unchecked {
            minAcceptableOut = expectedOut * (100 - cachedMaxSlippagePercent) / 100;
        }
        require(amountOutMin >= minAcceptableOut, "Router: Slippage protection triggered");

        amounts[1] = expectedOut;

        // Execute swap and emit event
        IPool(pool).swap(amountIn, input, to, amountOutMin);
        emit Swap(msg.sender, pool, input, amountIn, output, expectedOut);

        // Final validation
        require(amounts[1] >= amountOutMin, "Router: INSUFFICIENT_OUTPUT_AMOUNT");
    }

    function pause() external {
        require(msg.sender == factory || msg.sender == owner(), "Unauthorized");
        _pause();
    }

    function unpause() external {
        require(msg.sender == factory || msg.sender == owner(), "Unauthorized");
        _unpause();
    }

    // MEV Protection Admin Functions

    /// @notice Update maximum slippage percentage (owner only)
    /// @param _maxSlippagePercent New maximum slippage percentage (0-100)
    function setMaxSlippagePercent(uint256 _maxSlippagePercent) external onlyOwner {
        require(_maxSlippagePercent <= 100, "Router: Invalid slippage percent");
        maxSlippagePercent = _maxSlippagePercent;
    }

    /// @notice Update maximum gas price limit (owner only)
    /// @param _maxGasPrice New maximum gas price in wei
    function setMaxGasPrice(uint256 _maxGasPrice) external onlyOwner {
        maxGasPrice = _maxGasPrice;
    }

    /// @notice Update minimum delay between user operations (owner only)
    /// @param _minDelayBlocks New minimum delay in blocks
    function setMinDelayBlocks(uint256 _minDelayBlocks) external onlyOwner {
        minDelayBlocks = _minDelayBlocks;
    }

    /// @notice Update maximum trade size percentage (owner only)
    /// @param _maxTradeSizePercent New maximum trade size as percentage of pool reserves (0-100)
    function setMaxTradeSizePercent(uint256 _maxTradeSizePercent) external onlyOwner {
        require(_maxTradeSizePercent <= 100, "Router: Invalid trade size percent");
        maxTradeSizePercent = _maxTradeSizePercent;
    }

    // View functions for MEV protection status

    /// @notice Check if user can perform operation (rate limit check)
    /// @param user User address to check
    /// @return True if user can operate, false if rate limited
    function canUserOperate(address user) external view returns (bool) {
        return block.number > lastOperationBlock[user] + minDelayBlocks;
    }

    /// @notice Get user's last operation block
    /// @param user User address
    /// @return Last operation block number
    function getLastOperationBlock(address user) external view returns (uint256) {
        return lastOperationBlock[user];
    }
}
