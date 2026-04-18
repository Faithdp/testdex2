import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
// @nomicfoundation/hardhat-verify was removed to avoid duplicate Etherscan task registration
// when @nomiclabs/hardhat-etherscan is loaded through toolbox imports in tests.
// import "@nomicfoundation/hardhat-verify";
// import "@nomicfoundation/hardhat-toolbox"; // disabled to avoid typechain glob issue
import "@openzeppelin/hardhat-upgrades";
import "hardhat-gas-reporter";
import "hardhat-storage-layout";
import * as dotenv from "dotenv";

dotenv.config();

const PRIVATE_KEY = (process.env.PRIVATE_KEY || "").trim();
const defaultAccounts = /^0x[a-fA-F0-9]{64}$/.test(PRIVATE_KEY)
  ? [PRIVATE_KEY]
  : [];

const config: HardhatUserConfig = {
  solidity: {
    compilers: [
      {
        version: "0.8.30",
        compiler: "native",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
          viaIR: true, // Enable to handle stack depth issues
          evmVersion: "cancun",
        },
      },
    ],
  },
  networks: {
    hardhat: {
      forking: {
        // Enable forking only when explicitly requested via ENABLE_FORKING=true
        enabled: process.env.ENABLE_FORKING === "true" && !!process.env.MAINNET_RPC_URL,
        url: process.env.MAINNET_RPC_URL || "",
        blockNumber: parseInt(process.env.FORK_BLOCK_NUMBER || "0") || undefined,
      },
      // Note: allowUnlimitedContractSize disabled for production safety
      // Only enable locally if testing with large contracts
      allowUnlimitedContractSize: false,
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: 11155111,
    },
    mainnet: {
      url: process.env.MAINNET_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: 1,
    },
    polygon: {
      url: process.env.POLYGON_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: 137,
    },
    arbitrum: {
      url: process.env.ARBITRUM_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: 42161,
    },
    optimism: {
      url: process.env.OPTIMISM_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: 10,
    },
    arcTestnet: {
      url: process.env.ARC_RPC_URL || "https://rpc.testnet.arc.network",
      accounts: defaultAccounts,
      chainId: 5042002,
    },
    robinhoodTestnet: {
      url: process.env.ROBINHOOD_RPC_URL || "https://rpc.testnet.chain.robinhood.com",
      accounts: defaultAccounts,
      chainId: 46630,
    },
    // Tempo network (placeholder). Set TEMPO_RPC_URL and TEMPO_CHAIN_ID in .env
    tempoTestnet: {
      url: process.env.TEMPO_RPC_URL || "",
      accounts: defaultAccounts,
      chainId: parseInt(process.env.TEMPO_CHAIN_ID || "0") || undefined,
    },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    coinmarketcap: process.env.COINMARKETCAP_API_KEY,
    outputFile: "gas-report.txt",
    noColors: false,
  },
  etherscan: {
    apiKey: {
      mainnet: process.env.ETHERSCAN_API_KEY || "",
      sepolia: process.env.ETHERSCAN_API_KEY || "",
      polygon: process.env.POLYGONSCAN_API_KEY || "",
      arbitrumOne: process.env.ARBITRUMSCAN_API_KEY || "",
      optimisticEthereum: process.env.OPTIMISMSCAN_API_KEY || "",
      arcTestnet: process.env.ARC_BLOCKSCOUT_API_KEY || "",
    },
    customChains: [
      {
        network: "arcTestnet",
        chainId: 5042002,
        urls: {
          apiURL: "https://testnet.arcscan.app/api",
          browserURL: "https://testnet.arcscan.app",
        },
      },
      {
        network: "robinhoodTestnet",
        chainId: 46630,
        urls: {
          apiURL: "https://explorer.testnet.chain.robinhood.com/api",
          browserURL: "https://explorer.testnet.chain.robinhood.com",
        },
      },
      // Tempo testnet explorer can be configured via TEMPO_EXPLORER_API and TEMPO_EXPLORER_URL
      ...(process.env.TEMPO_EXPLORER_API && process.env.TEMPO_EXPLORER_URL
        ? [
            {
              network: "tempoTestnet",
              chainId: parseInt(process.env.TEMPO_CHAIN_ID || "0") || 0,
              urls: {
                apiURL: process.env.TEMPO_EXPLORER_API,
                browserURL: process.env.TEMPO_EXPLORER_URL,
              },
            },
          ]
        : []),
    ],
  },
  paths: {
    sources: "./contracts",
    tests: "./tests",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
