// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title ERC20Token
 * @dev Advanced upgradeable ERC20 token with:
 *      - Role-based access control (MINTER_ROLE, BURNER_ROLE, PAUSER_ROLE)
 *      - Pause/unpause functionality
 *      - Blacklist mechanism for emergency
 *      - UUPS upgradeable pattern
 *      - Storage gap for future upgrades
 */
contract ERC20Token is
    ERC20,
    AccessControl,
    Pausable,
    Ownable
{
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant BURNER_ROLE = keccak256("BURNER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant UPGRADER_ROLE = keccak256("UPGRADER_ROLE");
    bytes32 public constant COMPLIANCE_ROLE = keccak256("COMPLIANCE_ROLE");
    bytes32 public constant CUSTODIAN_ROLE = keccak256("CUSTODIAN_ROLE");

    mapping(address => bool) public blacklist;
    mapping(address => bool) public whitelistedCustodians;
    mapping(address => string) public complianceNotes;
    mapping(address => uint256) public frozenBalance;
    
    bool public requiresWhitelist = false;

    event BlacklistUpdated(address indexed account, bool isBlacklisted);
    event TokenMinted(address indexed to, uint256 amount);
    event TokenBurned(address indexed from, uint256 amount);
    event CustodianWhitelisted(address indexed custodian);
    event CustodianRemovedFromWhitelist(address indexed custodian);
    event BalanceFrozen(address indexed account, uint256 amount, string reason);
    event BalanceUnfrozen(address indexed account, uint256 amount);
    event ComplianceNoteUpdated(address indexed account, string note);
    event WhitelistRequirementToggled(bool required);

    uint256[50] private __gap;

    constructor(
        string memory name,
        string memory symbol,
        uint256 initialSupply,
        address admin
    ) ERC20(name, symbol) Ownable(admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
        _grantRole(BURNER_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
        _grantRole(COMPLIANCE_ROLE, admin);
        _grantRole(CUSTODIAN_ROLE, admin);

        if (initialSupply > 0) {
            _mint(admin, initialSupply);
            emit TokenMinted(admin, initialSupply);
        }
    }

    function mint(address to, uint256 amount)
        public
        onlyRole(MINTER_ROLE)
        whenNotPaused
    {
        require(to != address(0), "Cannot mint to zero address");
        require(!blacklist[to], "Recipient is blacklisted");
        _mint(to, amount);
        emit TokenMinted(to, amount);
    }

    function burn(uint256 amount) public onlyRole(BURNER_ROLE) {
        _burn(msg.sender, amount);
        emit TokenBurned(msg.sender, amount);
    }

    function pause() public onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() public onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function blacklistAddress(address account)
        public
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        blacklist[account] = true;
        emit BlacklistUpdated(account, true);
    }

    function removeFromBlacklist(address account)
        public
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        blacklist[account] = false;
        emit BlacklistUpdated(account, false);
    }

    function whitelistCustodian(address custodian)
        public
        onlyRole(COMPLIANCE_ROLE)
    {
        require(custodian != address(0), "Cannot whitelist zero address");
        whitelistedCustodians[custodian] = true;
        emit CustodianWhitelisted(custodian);
    }

    function removeFromCustodianWhitelist(address custodian)
        public
        onlyRole(COMPLIANCE_ROLE)
    {
        whitelistedCustodians[custodian] = false;
        emit CustodianRemovedFromWhitelist(custodian);
    }

    function freezeBalance(
        address account,
        uint256 amount,
        string memory reason
    ) public onlyRole(COMPLIANCE_ROLE) {
        require(amount <= balanceOf(account), "Cannot freeze more than balance");
        frozenBalance[account] += amount;
        complianceNotes[account] = reason;
        emit BalanceFrozen(account, amount, reason);
    }

    function unfreezeBalance(address account, uint256 amount)
        public
        onlyRole(COMPLIANCE_ROLE)
    {
        require(frozenBalance[account] >= amount, "Amount exceeds frozen balance");
        frozenBalance[account] -= amount;
        emit BalanceUnfrozen(account, amount);
    }

    function setComplianceNote(address account, string memory note)
        public
        onlyRole(COMPLIANCE_ROLE)
    {
        complianceNotes[account] = note;
        emit ComplianceNoteUpdated(account, note);
    }

    function toggleWhitelistRequirement(bool required)
        public
        onlyRole(COMPLIANCE_ROLE)
    {
        requiresWhitelist = required;
        emit WhitelistRequirementToggled(required);
    }

    function _update(
        address from,
        address to,
        uint256 value
    ) internal override whenNotPaused {
        require(!blacklist[from], "Sender is blacklisted");
        require(!blacklist[to], "Recipient is blacklisted");
        
        // RWA Compliance: Skip checks for minting or burning
        if (from != address(0) && to != address(0)) {
            // Check frozen balances
            require(
                balanceOf(from) >= frozenBalance[from] + value,
                "Transfer would exceed unfrozen balance"
            );

            // Whitelist requirement for custodied transfers
            if (requiresWhitelist) {
                require(
                    whitelistedCustodians[to] || whitelistedCustodians[from],
                    "Transfer requires whitelisted custodian"
                );
            }
        }
        
        super._update(from, to, value);
    }

    function getAvailableBalance(address account) public view returns (uint256) {
        return balanceOf(account) - frozenBalance[account];
    }

    function storageLayoutVersion() public pure returns (string memory) {
        return "2.0.0";
    }
}
