// SPDX-License-Identifier: MIT
pragma solidity ^0.8.22;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title Pool
 * @dev Liquidity pool contract for DEX with automatic market maker (AMM) logic
 * Implements LP token minting/burning and token swaps with fee collection
 */
contract Pool is ERC20, ReentrancyGuard, Pausable, Ownable {
    // Enhanced safe-transfer helpers with better error handling
    
    /// @notice Safe transfer tokens from one address to another
    /// @param token Token contract address
    /// @param from Source address
    /// @param to Recipient address
    /// @param value Amount to transfer
    function _safeTransferFrom(IERC20 token, address from, address to, uint256 value) internal {
        (bool success, bytes memory data) = address(token).call(abi.encodeWithSelector(0x23b872dd, from, to, value));
        require(success, "SafeERC20: transferFrom call failed");
        
        if (data.length > 0) {
            // Some tokens return bool, some don't return anything
            if (data.length == 32) {
                bool returned = abi.decode(data, (bool));
                require(returned, "SafeERC20: transferFrom returned false");
            }
            // If no return data or different format, assume success if call didn't revert
        }
    }

    function _safeTransfer(IERC20 token, address to, uint256 value) internal {
        (bool success, bytes memory data) = address(token).call(abi.encodeWithSelector(0xa9059cbb, to, value));
        require(success, "SafeERC20: transfer call failed");
        
        if (data.length > 0) {
            // Some tokens return bool, some don't return anything
            if (data.length == 32) {
                bool returned = abi.decode(data, (bool));
                require(returned, "SafeERC20: transfer returned false");
            }
            // If no return data or different format, assume success if call didn't revert
        }
    }

    address public token0;
    address public token1;
    address public factory;
    uint256 public feeBasisPoints; // e.g., 25 = 0.25%

    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant MINIMUM_LIQUIDITY = 1000;

    uint256 public reserve0;
    uint256 public reserve1;

    event Mint(address indexed sender, uint256 amount0, uint256 amount1, uint256 shares);
    event Burn(address indexed sender, uint256 amount0, uint256 amount1, uint256 shares);
    event Swap(address indexed sender, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint256 amountOut);
    event FeeUpdated(uint256 newFee);

    /// @notice Initialize pool with token pair and fee
    /// @param _token0 First token address
    /// @param _token1 Second token address
    /// @param _feeBasisPoints Fee in basis points (e.g., 25 = 0.25%)
    /// @param _factory Factory contract address
    constructor(address _token0, address _token1, uint256 _feeBasisPoints, address _factory)
        ERC20("Architect LP", "aLP")
        Ownable(msg.sender)
    {
        require(_token0 != _token1, "Identical tokens");
        token0 = _token0;
        token1 = _token1;
        feeBasisPoints = _feeBasisPoints;
        factory = _factory;
    }

    modifier onlyFactory() {
        require(msg.sender == factory, "Only factory");
        _;
    }

    /// @notice Set the trading fee
    /// @param _feeBasisPoints New fee in basis points
    function setFee(uint256 _feeBasisPoints) external onlyFactory {
        require(_feeBasisPoints < BPS_DENOMINATOR, "Invalid fee");
        feeBasisPoints = _feeBasisPoints;
        emit FeeUpdated(_feeBasisPoints);
    }

    /// @notice Get current pool reserves
    /// @return reserve0 Amount of token0 in reserve
    /// @return reserve1 Amount of token1 in reserve
    function getReserves() public view returns (uint256, uint256) {
        return (reserve0, reserve1);
    }

    /// @notice Update internal reserves (internal function)
    function _updateReserves(uint256 _reserve0, uint256 _reserve1) internal {
        reserve0 = _reserve0;
        reserve1 = _reserve1;
    }

    /// @notice Add liquidity to the pool with gas optimizations
    /// @param amount0 Amount of token0 to add
    /// @param amount1 Amount of token1 to add
    /// @param to Address receiving LP tokens
    /// @return shares Amount of LP tokens minted
    /// @custom:gas-optimization Caches totalSupply and uses unchecked blocks for safe operations
    function addLiquidity(uint256 amount0, uint256 amount1, address to) external nonReentrant whenNotPaused returns (uint256 shares) {
        require(amount0 > 0 && amount1 > 0, "Invalid amounts");

        // Tokens should already be transferred to this contract by the router
        // (Uniswap-style): do not pull tokens here to avoid double-transfer.

        // Gas optimization: Cache totalSupply
        uint256 _totalSupply = totalSupply();
        if (_totalSupply == 0) {
            // Gas optimization: Use unchecked for sqrt calculation
            unchecked {
                shares = _sqrt(amount0 * amount1);
            }
            require(shares >= MINIMUM_LIQUIDITY, "Pool: INSUFFICIENT_INITIAL_LIQUIDITY_MINTED");
            _mint(to, shares);
        } else {
            // Gas optimization: Cache reserves and calculate shares with unchecked blocks
            uint256 cachedReserve0 = reserve0;
            uint256 cachedReserve1 = reserve1;
            uint256 share0;
            uint256 share1;
            unchecked {
                share0 = (amount0 * _totalSupply) / cachedReserve0;
                share1 = (amount1 * _totalSupply) / cachedReserve1;
            }
            shares = share0 < share1 ? share0 : share1;
            require(shares > 0, "Insufficient liquidity minted");
            _mint(to, shares);
        }

        // Gas optimization: Cache token addresses and use unchecked for reserve updates
        address cachedToken0 = token0;
        address cachedToken1 = token1;
        uint256 _reserve0;
        uint256 _reserve1;
        unchecked {
            _reserve0 = IERC20(cachedToken0).balanceOf(address(this));
            _reserve1 = IERC20(cachedToken1).balanceOf(address(this));
            _updateReserves(_reserve0, _reserve1);
        }

        emit Mint(msg.sender, amount0, amount1, shares);
    }

    /// @notice Remove liquidity from the pool with gas optimizations
    /// @param shares Amount of LP tokens to burn
    /// @param to Address receiving token0 and token1
    /// @return amount0 Amount of token0 returned
    /// @return amount1 Amount of token1 returned
    /// @custom:gas-optimization Caches totalSupply and reserves, uses unchecked blocks for safe operations
    function removeLiquidity(uint256 shares, address to) external nonReentrant whenNotPaused returns (uint256 amount0, uint256 amount1) {
        require(shares > 0, "Zero shares");

        // Gas optimization: Cache totalSupply and reserves
        uint256 _totalSupply = totalSupply();
        uint256 cachedReserve0 = reserve0;
        uint256 cachedReserve1 = reserve1;

        // Gas optimization: Use unchecked for proportional calculations
        unchecked {
            amount0 = (cachedReserve0 * shares) / _totalSupply;
            amount1 = (cachedReserve1 * shares) / _totalSupply;
        }

        _burn(msg.sender, shares);

        // Gas optimization: Cache token addresses
        address cachedToken0 = token0;
        address cachedToken1 = token1;
        _safeTransfer(IERC20(cachedToken0), to, amount0);
        _safeTransfer(IERC20(cachedToken1), to, amount1);

        // Gas optimization: Update reserves with cached addresses and unchecked block
        uint256 _reserve0;
        uint256 _reserve1;
        unchecked {
            _reserve0 = IERC20(cachedToken0).balanceOf(address(this));
            _reserve1 = IERC20(cachedToken1).balanceOf(address(this));
            _updateReserves(_reserve0, _reserve1);
        }

        emit Burn(msg.sender, amount0, amount1, shares);
    }

    /// @notice Calculate output amount for a given input with improved precision and gas optimization
    /// @dev Implements Uniswap V2 constant product formula: (x + dx) * (y - dy) = x * y
    /// @dev Formula derivation: dy = (dx * y * (1-fee)) / (x + dx * (1-fee))
    /// @dev Where: x = reserveIn, y = reserveOut, dx = amountIn, dy = amountOut, fee = feeBasisPoints/10000
    /// @param amountIn Amount of input tokens (must be > 0)
    /// @param tokenIn Address of input token (must be token0 or token1)
    /// @return amountOut Expected output amount after fees with precision handling
    /// @custom:math amountOut = (amountIn * (1 - fee) * reserveOut) / (reserveIn + amountIn * (1 - fee))
    /// @custom:precision Uses BPS_DENOMINATOR (10000) for fee calculations to maintain precision
    /// @custom:security Validates sufficient liquidity and prevents division by zero
    /// @custom:gas-optimization Uses unchecked blocks for safe arithmetic operations
    function getAmountOut(uint256 amountIn, address tokenIn) public view returns (uint256) {
        require(amountIn > 0, "Insufficient input");
        (uint256 _reserveIn, uint256 _reserveOut) = tokenIn == token0 ? (reserve0, reserve1) : (reserve1, reserve0);
        require(_reserveIn > 0 && _reserveOut > 0, "Insufficient liquidity");

        // Gas optimization: Cache fee calculation
        uint256 cachedFee = feeBasisPoints;
        uint256 cachedDenominator = BPS_DENOMINATOR;

        // Apply fee: amountInWithFee = amountIn * (10000 - fee) / 10000
        // Gas optimization: Use unchecked for multiplication that won't overflow
        uint256 amountInWithFee;
        unchecked {
            amountInWithFee = (amountIn * (cachedDenominator - cachedFee)) / cachedDenominator;
        }

        // Uniswap V2 formula: amountOut = (amountInWithFee * reserveOut) / (reserveIn + amountInWithFee)
        // Gas optimization: Calculate numerator and denominator separately
        uint256 numerator;
        uint256 denominator;
        unchecked {
            numerator = amountInWithFee * _reserveOut;
            denominator = _reserveIn + amountInWithFee;
        }

        // Ensure we don't divide by zero (shouldn't happen due to require above)
        require(denominator > 0, "Division by zero");

        uint256 amountOut = numerator / denominator;

        // Ensure minimum output to prevent dust amounts
        require(amountOut > 0, "Insufficient output amount");

        return amountOut;
    }

    /// @notice Swap tokens in the pool with gas optimizations
    /// @param amountIn Amount of input tokens (must be transferred to pool first)
    /// @param tokenIn Address of input token
    /// @param to Address receiving output tokens
    /// @param minAmountOut Minimum acceptable output amount (slippage protection)
    /// @return amountOut Actual output amount
    /// @custom:gas-optimization Caches token addresses and uses unchecked blocks for safe operations
    function swap(uint256 amountIn, address tokenIn, address to, uint256 minAmountOut) external nonReentrant whenNotPaused returns (uint256 amountOut) {
        require(amountIn > 0, "Zero input");
        require(tokenIn == token0 || tokenIn == token1, "Invalid tokenIn");

        // Gas optimization: Cache token addresses
        address cachedToken0 = token0;
        address cachedToken1 = token1;
        address tokenOut = tokenIn == cachedToken0 ? cachedToken1 : cachedToken0;

        // Caller (router) must transfer `amountIn` to this contract before calling
        // compute amountOut from reserves
        amountOut = getAmountOut(amountIn, tokenIn);
        require(amountOut >= minAmountOut, "Slippage limit");

        _safeTransfer(IERC20(tokenOut), to, amountOut);

        // Gas optimization: Update reserves with cached token addresses and unchecked block
        uint256 _reserve0;
        uint256 _reserve1;
        unchecked {
            _reserve0 = IERC20(cachedToken0).balanceOf(address(this));
            _reserve1 = IERC20(cachedToken1).balanceOf(address(this));
            _updateReserves(_reserve0, _reserve1);
        }

        emit Swap(msg.sender, tokenIn, amountIn, tokenOut, amountOut);
    }

    /// @notice Pause the pool (only factory can call)
    function pause() external onlyFactory {
        _pause();
    }

    /// @notice Unpause the pool (only factory can call)
    function unpause() external onlyFactory {
        _unpause();
    }

    /// @notice Compute integer square root
    /// @param y Number to compute square root of
    /// @return z The integer square root of y
    function _sqrt(uint y) internal pure returns (uint z) {
        if (y > 3) {
            z = y;
            uint x = y / 2 + 1;
            while (x < z) {
                z = x;
                x = (y / x + x) / 2;
            }
        } else if (y != 0) {
            z = 1;
        }
    }
}
