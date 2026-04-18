// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title Faucet
 * @dev A multi-token faucet with cooldown periods, streak rewards, and points system
 */
contract Faucet is Ownable, Pausable, ReentrancyGuard {
    // ====================== CONSTANTS ======================
    uint256 public constant MINIMUM_GAS_RESERVE = 5e6; // 5 USDC (6 decimals)
    uint256 public constant COOLDOWN_PERIOD = 24 hours;
    uint256 public constant STREAK_THRESHOLD = 7; // 7 days for streak bonus
    uint256 public constant STREAK_MULTIPLIER = 2; // 2x tokens for streak
    uint256 public constant POINTS_PER_REQUEST = 10; // Points awarded per faucet request
    
    // ====================== STATE VARIABLES ======================
    
    // Token addresses
    IERC20 public tokenA;
    IERC20 public tokenB;
    IERC20 public usdcToken; // For gas reserve validation
    
    // Drip amounts (configurable)
    uint256 public dripAmountA = 10e18; // 10 TokenA per drip
    uint256 public dripAmountB = 2e18; // 2 TokenB per drip
    
    // Faucet enabled/disabled per token
    mapping(address => bool) public isFaucetEnabled;
    
    // User request tracking - per token per user
    mapping(address => mapping(address => uint256)) public lastRequestTime; // user => token => timestamp
    mapping(address => mapping(address => uint256)) public consecutiveDays; // user => token => streak counter
    mapping(address => mapping(address => uint256)) public lastStreakUpdateTime; // user => token => timestamp
    
    // Leaderboard points
    mapping(address => uint256) public userPoints;
    address[] public leaderboard;
    mapping(address => bool) public isOnLeaderboard;
    
    // Faucet balance tracking
    mapping(address => uint256) public tokenFaucetBalance;
    
    // Testing flag to skip gas reserve check
    bool public skipGasCheck = false;
    
    // Admin functions
    address[] public faucetAdmins;
    mapping(address => bool) public isFaucetAdmin;
    
    // Toggle testing mode
    function setSkipGasCheck(bool _skip) external onlyOwner {
        skipGasCheck = _skip;
    }
    
    // Events
    event FaucetRequested(
        address indexed user,
        address indexed token,
        uint256 amount,
        uint256 multiplier,
        bool streakBonus
    );
    
    event StreakUpdated(address indexed user, uint256 newStreak);
    event PointsAwarded(address indexed user, uint256 points, uint256 totalPoints);
    event FaucetFunded(address indexed token, uint256 amount);
    event FaucetWithdrawn(address indexed token, uint256 amount, address indexed recipient);
    event CooldownEnforced(address indexed user, uint256 timeRemaining);
    event InsufficientGasReserve(address indexed user);
    event AdminAdded(address indexed admin);
    event AdminRemoved(address indexed admin);
    event TokenConfigured(address indexed token, bool enabled);
    event DripAmountUpdated(address indexed token, uint256 newAmount);
    
    // ====================== MODIFIERS ======================
    
    modifier onlyFaucetAdmin() {
        require(msg.sender == owner() || isFaucetAdmin[msg.sender], "Not faucet admin");
        _;
    }
    
    modifier hasMinimumGasReserve() {
        if (!skipGasCheck) {
            uint256 balance = usdcToken.balanceOf(msg.sender);
            require(balance >= MINIMUM_GAS_RESERVE, "Insufficient gas reserve (need 5 USDC)");
        }
        _;
    }
    
    modifier cooldownNotActive(address _token) {
        uint256 elapsed = block.timestamp - lastRequestTime[msg.sender][_token];
        require(elapsed >= COOLDOWN_PERIOD, "Cooldown period active");
        _;
    }
    
    // ====================== CONSTRUCTOR ======================
    
    constructor(
        address _tokenA,
        address _tokenB,
        address _usdc
    ) Ownable(msg.sender) {
        require(_tokenA != address(0), "Invalid tokenA address");
        require(_tokenB != address(0), "Invalid tokenB address");
        require(_usdc != address(0), "Invalid USDC address");
        
        tokenA = IERC20(_tokenA);
        tokenB = IERC20(_tokenB);
        usdcToken = IERC20(_usdc);
        
        // Enable both token faucets by default
        isFaucetEnabled[address(tokenA)] = true;
        isFaucetEnabled[address(tokenB)] = true;
    }
    
    // ====================== FAUCET REQUEST FUNCTIONS ======================
    
    /**
     * @dev Request tokens from faucet
     * @param _token Address of the token to request (tokenA or tokenB)
     */
    function requestFaucet(address _token) external nonReentrant whenNotPaused hasMinimumGasReserve cooldownNotActive(_token) {
        require(isFaucetEnabled[_token], "Faucet disabled for this token");
        require(_token == address(tokenA) || _token == address(tokenB), "Invalid token");
        
        uint256 dripAmount = _token == address(tokenA) ? dripAmountA : dripAmountB;
        bool hasStreakBonus = false;
        uint256 multiplier = 1;
        
        // Update streak counter for this token
        (uint256 newStreak, bool streakActive) = _updateStreak(msg.sender, _token);
        
        // Apply streak bonus if threshold reached
        if (newStreak >= STREAK_THRESHOLD && streakActive) {
            dripAmount = dripAmount * STREAK_MULTIPLIER;
            multiplier = STREAK_MULTIPLIER;
            hasStreakBonus = true;
        }
        
        // Verify sufficient balance in faucet
        IERC20 token = IERC20(_token);
        require(token.balanceOf(address(this)) >= dripAmount, "Insufficient faucet balance");
        
        // Update request tracking for this token
        lastRequestTime[msg.sender][_token] = block.timestamp;
        
        // Award points
        _awardPoints(msg.sender, POINTS_PER_REQUEST);
        
        // Transfer tokens
        require(token.transfer(msg.sender, dripAmount), "Transfer failed");
        
        emit FaucetRequested(msg.sender, _token, dripAmount, multiplier, hasStreakBonus);
    }
    
    /**
     * @dev Request both TokenA and TokenB in one transaction
     * Note: This shares a single cooldown - if you want independent cooldowns, call requestFaucet twice
     */
    function requestBothTokens() external nonReentrant whenNotPaused hasMinimumGasReserve cooldownNotActive(address(tokenA)) {
        require(isFaucetEnabled[address(tokenA)], "TokenA faucet disabled");
        require(isFaucetEnabled[address(tokenB)], "TokenB faucet disabled");
        
        // Explicit check for TokenB cooldown
        require(
            block.timestamp - lastRequestTime[msg.sender][address(tokenB)] >= COOLDOWN_PERIOD,
            "TokenB cooldown active"
        );
        
        uint256 amountA = dripAmountA;
        uint256 amountB = dripAmountB;
        bool hasStreakBonus = false;
        uint256 multiplier = 1;
        
        // Update streak counter for TokenA (using TokenA for shared cooldown tracking)
        (uint256 newStreak, bool streakActive) = _updateStreak(msg.sender, address(tokenA));
        
        // Apply streak bonus if threshold reached
        if (newStreak >= STREAK_THRESHOLD && streakActive) {
            amountA = amountA * STREAK_MULTIPLIER;
            amountB = amountB * STREAK_MULTIPLIER;
            multiplier = STREAK_MULTIPLIER;
            hasStreakBonus = true;
        }
        
        // Verify sufficient balance in both faucets
        require(tokenA.balanceOf(address(this)) >= amountA, "Insufficient TokenA balance");
        require(tokenB.balanceOf(address(this)) >= amountB, "Insufficient TokenB balance");
        
        // Update request tracking for both tokens to enforce shared cooldown
        lastRequestTime[msg.sender][address(tokenA)] = block.timestamp;
        lastRequestTime[msg.sender][address(tokenB)] = block.timestamp;
        
        // Award points
        _awardPoints(msg.sender, POINTS_PER_REQUEST * 2);
        
        // Transfer both tokens
        require(tokenA.transfer(msg.sender, amountA), "TokenA transfer failed");
        require(tokenB.transfer(msg.sender, amountB), "TokenB transfer failed");
        
        emit FaucetRequested(msg.sender, address(tokenA), amountA, multiplier, hasStreakBonus);
        emit FaucetRequested(msg.sender, address(tokenB), amountB, multiplier, hasStreakBonus);
    }
    
    // ====================== STREAK & POINTS FUNCTIONS ======================
    
    /**
     * @dev Update user streak counter for a specific token
     * @param _user Address of the user
     * @param _token Address of the token
     * @return newStreak Updated streak count
     * @return streakActive Whether the streak is still active
     */
    function _updateStreak(address _user, address _token) internal returns (uint256 newStreak, bool streakActive) {
        uint256 timeSinceLastUpdate = block.timestamp - lastStreakUpdateTime[_user][_token];
        
        if (lastStreakUpdateTime[_user][_token] == 0) {
            // First request
            consecutiveDays[_user][_token] = 1;
            lastStreakUpdateTime[_user][_token] = block.timestamp;
            return (1, true);
        }
        
        // Check if user missed a day (>48 hours since last update)
        if (timeSinceLastUpdate > COOLDOWN_PERIOD * 2) {
            // Missed a day, reset streak
            consecutiveDays[_user][_token] = 1;
            lastStreakUpdateTime[_user][_token] = block.timestamp;
            emit StreakUpdated(_user, 1);
        } else if (timeSinceLastUpdate >= COOLDOWN_PERIOD) {
            // Within 48 hours, increment streak
            consecutiveDays[_user][_token] += 1;
            lastStreakUpdateTime[_user][_token] = block.timestamp;
            emit StreakUpdated(_user, consecutiveDays[_user][_token]);
        } else {
            // Streak broken if requesting within 24 hours (shouldn't happen due to cooldown)
            consecutiveDays[_user][_token] = 1;
        }
        
        return (consecutiveDays[_user][_token], true);
    }
    
    /**
     * @dev Award points to user and update leaderboard
     * @param _user Address of the user
     * @param _points Points to award
     */
    function _awardPoints(address _user, uint256 _points) internal {
        userPoints[_user] += _points;
        
        // Add to leaderboard if not already there
        if (!isOnLeaderboard[_user]) {
            leaderboard.push(_user);
            isOnLeaderboard[_user] = true;
        }
        
        // Emit event for PointsAwarded - leaderboard will be sorted off-chain via indexer/frontend
        emit PointsAwarded(_user, _points, userPoints[_user]);
    }
    
    /**
     * @dev Get user streak information for a token
     * @param _user Address of the user
     * @param _token Address of the token
     * @return streak Current streak count
     * @return timeUntilNextStreak Time until next streak increment (in seconds)
     */
    function getUserStreak(address _user, address _token) external view returns (uint256 streak, uint256 timeUntilNextStreak) {
        streak = consecutiveDays[_user][_token];
        
        if (lastStreakUpdateTime[_user][_token] == 0) {
            timeUntilNextStreak = 0;
        } else {
            uint256 elapsed = block.timestamp - lastStreakUpdateTime[_user][_token];
            timeUntilNextStreak = elapsed >= COOLDOWN_PERIOD ? 0 : COOLDOWN_PERIOD - elapsed;
        }
    }
    
    /**
     * @dev Get cooldown remaining for user on a specific token
     * @param _user Address of the user
     * @param _token Address of the token
     * @return timeRemaining Seconds until user can request this token again
     */
    function getCooldownRemaining(address _user, address _token) external view returns (uint256 timeRemaining) {
        uint256 elapsed = block.timestamp - lastRequestTime[_user][_token];
        
        if (lastRequestTime[_user][_token] == 0 || elapsed >= COOLDOWN_PERIOD) {
            return 0;
        }
        
        return COOLDOWN_PERIOD - elapsed;
    }
    
    // ====================== LEADERBOARD FUNCTIONS ======================
    
    /**
     * @dev Get top leaderboard entries
     * @param _limit Number of entries to return
     * @return users Array of user addresses
     * @return points Array of corresponding points
     */
    function getLeaderboard(uint256 _limit) external view returns (address[] memory users, uint256[] memory points) {
        uint256 length = _limit > leaderboard.length ? leaderboard.length : _limit;
        
        users = new address[](length);
        points = new uint256[](length);
        
        for (uint256 i = 0; i < length; i++) {
            users[i] = leaderboard[i];
            points[i] = userPoints[leaderboard[i]];
        }
    }
    
    /**
     * @dev Get user rank on leaderboard
     * @param _user Address of the user
     * @return rank User's rank (1-indexed, 0 if not on leaderboard)
     */
    function getUserRank(address _user) external view returns (uint256 rank) {
        for (uint256 i = 0; i < leaderboard.length; i++) {
            if (leaderboard[i] == _user) {
                return i + 1;
            }
        }
        return 0;
    }
    
    // ====================== ADMIN FUNCTIONS ======================
    
    /**
     * @dev Fund the faucet with tokens
     * @param _token Address of the token to fund
     * @param _amount Amount to fund
     */
    function fundFaucet(address _token, uint256 _amount) external onlyFaucetAdmin {
        require(_token == address(tokenA) || _token == address(tokenB), "Invalid token");
        require(_amount > 0, "Amount must be > 0");
        
        IERC20 token = IERC20(_token);
        require(
            token.transferFrom(msg.sender, address(this), _amount),
            "Transfer failed"
        );
        
        emit FaucetFunded(_token, _amount);
    }
    
    /**
     * @dev Withdraw tokens from faucet (admin only)
     * @param _token Address of the token to withdraw
     * @param _amount Amount to withdraw
     * @param _recipient Recipient address
     */
    function withdrawFaucet(
        address _token,
        uint256 _amount,
        address _recipient
    ) external onlyFaucetAdmin {
        require(_token == address(tokenA) || _token == address(tokenB), "Invalid token");
        require(_amount > 0, "Amount must be > 0");
        require(_recipient != address(0), "Invalid recipient");
        
        IERC20 token = IERC20(_token);
        require(token.balanceOf(address(this)) >= _amount, "Insufficient balance");
        
        require(token.transfer(_recipient, _amount), "Transfer failed");
        
        emit FaucetWithdrawn(_token, _amount, _recipient);
    }
    
    /**
     * @dev Toggle faucet enabled/disabled for a token
     * @param _token Address of the token
     * @param _enabled Whether to enable or disable
     */
    function setFaucetEnabled(address _token, bool _enabled) external onlyFaucetAdmin {
        require(_token == address(tokenA) || _token == address(tokenB), "Invalid token");
        isFaucetEnabled[_token] = _enabled;
        emit TokenConfigured(_token, _enabled);
    }
    
    /**
     * @dev Add a faucet admin
     * @param _admin Address to add as admin
     */
    function addFaucetAdmin(address _admin) external onlyOwner {
        require(_admin != address(0), "Invalid admin address");
        require(!isFaucetAdmin[_admin], "Already admin");
        
        isFaucetAdmin[_admin] = true;
        faucetAdmins.push(_admin);
        emit AdminAdded(_admin);
    }
    
    /**
     * @dev Remove a faucet admin
     * @param _admin Address to remove as admin
     */
    function removeFaucetAdmin(address _admin) external onlyOwner {
        require(isFaucetAdmin[_admin], "Not admin");
        
        isFaucetAdmin[_admin] = false;
        for (uint256 i = 0; i < faucetAdmins.length; i++) {
            if (faucetAdmins[i] == _admin) {
                faucetAdmins[i] = faucetAdmins[faucetAdmins.length - 1];
                faucetAdmins.pop();
                break;
            }
        }
        emit AdminRemoved(_admin);
    }
    
    /**
     * @dev Pause the faucet
     */
    function pauseFaucet() external onlyOwner {
        _pause();
    }
    
    /**
     * @dev Unpause the faucet
     */
    function unpauseFaucet() external onlyOwner {
        _unpause();
    }
    
    /**
     * @dev Get faucet admin count
     */
    function getFaucetAdminCount() external view returns (uint256) {
        return faucetAdmins.length;
    }
    
    /**
     * @dev Get faucet admin at index
     */
    function getFaucetAdminAt(uint256 _index) external view returns (address) {
        require(_index < faucetAdmins.length, "Index out of bounds");
        return faucetAdmins[_index];
    }
    
    /**
     * @dev Reset user streak for a specific token (admin only, for special circumstances)
     * @param _user Address of the user
     * @param _token Address of the token
     */
    function resetUserStreak(address _user, address _token) external onlyOwner {
        consecutiveDays[_user][_token] = 0;
        lastStreakUpdateTime[_user][_token] = 0;
        lastRequestTime[_user][_token] = 0;
        emit StreakUpdated(_user, 0);
    }
    
    /**
     * @dev Set drip amount for TokenA
     * @param _amount New drip amount for TokenA
     */
    function setDripAmountA(uint256 _amount) external onlyOwner {
        require(_amount > 0, "Amount must be > 0");
        dripAmountA = _amount;
        emit DripAmountUpdated(address(tokenA), _amount);
    }
    
    /**
     * @dev Set drip amount for TokenB
     * @param _amount New drip amount for TokenB
     */
    function setDripAmountB(uint256 _amount) external onlyOwner {
        require(_amount > 0, "Amount must be > 0");
        dripAmountB = _amount;
        emit DripAmountUpdated(address(tokenB), _amount);
    }
    
    /**
     * @dev Get current drip amounts
     * @return dripA Current drip amount for TokenA
     * @return dripB Current drip amount for TokenB
     */
    function getDripAmounts() external view returns (uint256 dripA, uint256 dripB) {
        return (dripAmountA, dripAmountB);
    }
}
