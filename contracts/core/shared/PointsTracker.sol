// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title PointsTracker
 * @dev Shared points registry for the Hydra DEX ecosystem
 * Replaces inline points logic from Faucet.sol and provides
 * centralized points tracking, leaderboard, and eligibility checks
 */
contract PointsTracker is Ownable, ReentrancyGuard {
    // ====================== CONSTANTS ======================
    bytes32 public constant SOURCE_FAUCET = keccak256("FAUCET");
    bytes32 public constant SOURCE_DEMO_TRADE = keccak256("DEMO_TRADE");
    bytes32 public constant SOURCE_COPY_TRADE = keccak256("COPY_TRADE");

    uint256 public constant BRONZE_THRESHOLD = 100;
    uint256 public constant SILVER_THRESHOLD = 500;
    uint256 public constant GOLD_THRESHOLD = 1000;

    // ====================== STORAGE ======================
    mapping(address => uint256) public userPoints;
    mapping(address => mapping(bytes32 => uint256)) public pointsBySource;
    address[] public leaderboard;
    mapping(address => bool) public isOnLeaderboard;
    mapping(address => bool) public authorisedWriters;
    uint256 public copyTradingMinPoints = 200;

    // ====================== EVENTS ======================
    event PointsAwarded(address indexed user, uint256 points, bytes32 source, uint256 total);
    event WriterAuthorised(address indexed writer);
    event WriterRevoked(address indexed writer);
    event CopyMinPointsUpdated(uint256 newMin);

    // ====================== MODIFIERS ======================
    modifier onlyWriter() {
        require(authorisedWriters[msg.sender] || msg.sender == owner(), "Not authorised writer");
        _;
    }

    // ====================== CONSTRUCTOR ======================
    constructor(address _owner) Ownable(_owner) {}

    // ====================== ADMIN FUNCTIONS ======================
    function authoriseWriter(address writer) external onlyOwner {
        authorisedWriters[writer] = true;
        emit WriterAuthorised(writer);
    }

    function revokeWriter(address writer) external onlyOwner {
        authorisedWriters[writer] = false;
        emit WriterRevoked(writer);
    }

    function setCopyTradingMinPoints(uint256 minPoints) external onlyOwner {
        copyTradingMinPoints = minPoints;
        emit CopyMinPointsUpdated(minPoints);
    }

    // ====================== POINTS FUNCTIONS ======================
    function awardPoints(address user, uint256 points, bytes32 source) external onlyWriter nonReentrant {
        require(user != address(0), "Invalid user");
        require(points > 0, "Points must be > 0");

        userPoints[user] += points;
        pointsBySource[user][source] += points;

        if (!isOnLeaderboard[user]) {
            leaderboard.push(user);
            isOnLeaderboard[user] = true;
        }

        emit PointsAwarded(user, points, source, userPoints[user]);
    }

    // ====================== VIEW FUNCTIONS ======================
    function getLeaderboard(uint256 limit) external view returns (address[] memory users, uint256[] memory points) {
        uint256 len = limit > leaderboard.length ? leaderboard.length : limit;
        users = new address[](len);
        points = new uint256[](len);

        // Copy leaderboard data
        for (uint256 i = 0; i < len; i++) {
            users[i] = leaderboard[i];
            points[i] = userPoints[leaderboard[i]];
        }

        // Bubble sort descending by points
        for (uint256 i = 0; i < len; i++) {
            for (uint256 j = i + 1; j < len; j++) {
                if (points[j] > points[i]) {
                    // Swap
                    (users[i], users[j]) = (users[j], users[i]);
                    (points[i], points[j]) = (points[j], points[i]);
                }
            }
        }
    }

    function getUserRank(address user) external view returns (uint256 rank) {
        uint256 userPts = userPoints[user];
        rank = 1;
        for (uint256 i = 0; i < leaderboard.length; i++) {
            if (userPoints[leaderboard[i]] > userPts) {
                rank++;
            }
        }
    }

    function isEligibleForCopyTrading(address trader) external view returns (bool) {
        return userPoints[trader] >= copyTradingMinPoints;
    }

    function getAchievementTier(address user) external view returns (uint8) {
        uint256 pts = userPoints[user];
        if (pts >= GOLD_THRESHOLD) return 3;
        if (pts >= SILVER_THRESHOLD) return 2;
        if (pts >= BRONZE_THRESHOLD) return 1;
        return 0;
    }

    function leaderboardLength() external view returns (uint256) {
        return leaderboard.length;
    }
}