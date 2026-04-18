type NetworkTokenConfig = {
  nameA: string;
  symbolA: string;
  nameB: string;
  symbolB: string;
  initialSupply: string;
  decimals: number;
};

type NetworkPoolConfig = {
  volatileFeeBps: number;
  stableFeeBps: number;
  // Optional array of supported fee tiers (in basis points) for UI/deployer choices
  feeTiers?: number[];
  supportedPairs: ("volatile" | "stable")[];
};

type NetworkLiquidityConfig = {
  initialAmountA: string;
  initialAmountB: string;
};

type NetworkGasConfig = {
  gasLimit?: string;
  gasPrice?: string;
  priorityFee?: string;
};

type ModulesConfig = {
  staking: boolean;
  demoTrading: boolean;
  yieldFarming: boolean;
  lending: boolean;
  copyTrading: boolean;
  nftMarketplace: boolean;
};

type NetworkConfig = {
  name: string;
  chainId: number;
  rpcUrl: string;
  token: NetworkTokenConfig;
  pool: NetworkPoolConfig;
  liquidity: NetworkLiquidityConfig;
  gasConfig: NetworkGasConfig;
  modules: ModulesConfig;
  // Optional fields for network-specific developer requirements
  faucetUrl?: string;
  requiresKYC?: boolean;
  incentives?: {
    enabled: boolean;
    program?: string;
  };
};

const NETWORK_CONFIGS: Record<string, NetworkConfig> = {
  arcTestnet: {
    name: "Arc Testnet",
    chainId: 5042002,
    rpcUrl: process.env.ARC_RPC_URL || "https://rpc.testnet.arc.network",
    token: {
      nameA: "Arc Token A",
      symbolA: "ARC-A",
      nameB: "Arc Token B",
      symbolB: "ARC-B",
      initialSupply: "1000000",
      decimals: 18,
    },
    pool: {
      volatileFeeBps: 25,
      stableFeeBps: 5,
      // Common AMM fee tiers
      feeTiers: [5, 30, 100],
      supportedPairs: ["volatile", "stable"],
    },
    liquidity: {
      initialAmountA: "5000",
      initialAmountB: "5000",
    },
    gasConfig: {
      gasLimit: "8000000",
    },
    modules: {
      staking: true,
      demoTrading: true,
      yieldFarming: true,
      lending: true,
      copyTrading: true,
      nftMarketplace: true,
    },
  },
  robinhoodTestnet: {
    name: "RobinHood Testnet",
    chainId: 46630,
    rpcUrl: process.env.ROBINHOOD_RPC_URL || "https://rpc.testnet.chain.robinhood.com",
    token: {
      nameA: "RobinHood Token A",
      symbolA: "RHD-A",
      nameB: "RobinHood Token B",
      symbolB: "RHD-B",
      initialSupply: "2000000",
      decimals: 18,
    },
    pool: {
      volatileFeeBps: 30,
      stableFeeBps: 5,
      // Common AMM fee tiers: 5 bps, 30 bps, 100 bps
      feeTiers: [5, 30, 100],
      supportedPairs: ["volatile"],
    },
    liquidity: {
      initialAmountA: "10000",
      initialAmountB: "10000",
    },
    gasConfig: {
      gasLimit: "10000000",
    },
    faucetUrl: process.env.ROBINHOOD_FAUCET_URL || "https://testnet.chain.robinhood.com/faucet",
    requiresKYC: false,
    incentives: {
      enabled: false,
    },
    modules: {
      staking: false,
      demoTrading: false,
      yieldFarming: false,
      lending: false,
      copyTrading: false,
      nftMarketplace: false,
    },
  },
  tempoTestnet: {
    name: "Tempo Testnet",
    chainId: parseInt(process.env.TEMPO_CHAIN_ID || "0") || 9999,
    rpcUrl: process.env.TEMPO_RPC_URL || "https://tempo-rpc.local",
    token: {
      nameA: "Tempo Token A",
      symbolA: "TEMPO-A",
      nameB: "Tempo Token B",
      symbolB: "TEMPO-B",
      initialSupply: process.env.TEMPO_TOKEN_SUPPLY || "5000000",
      decimals: 18,
    },
    pool: {
      volatileFeeBps: parseInt(process.env.TEMPO_VOLATILE_FEE || "25"),
      stableFeeBps: parseInt(process.env.TEMPO_STABLE_FEE || "5"),
      // Common AMM fee tiers
      feeTiers: [5, 30, 100],
      supportedPairs: ["volatile"],
    },
    liquidity: {
      initialAmountA: process.env.TEMPO_LIQUIDITY_A || "1000",
      initialAmountB: process.env.TEMPO_LIQUIDITY_B || "1000",
    },
    faucetUrl: process.env.TEMPO_FAUCET_URL || "https://docs.tempo.xyz/quickstart/faucet?tab-1=fund-an-address",
    gasConfig: {},
    modules: {
      staking: false,
      demoTrading: false,
      yieldFarming: false,
      lending: false,
      copyTrading: false,
      nftMarketplace: false,
    },
  },
  hardhat: {
    name: "Hardhat Local",
    chainId: 31337,
    rpcUrl: process.env.HARDHAT_RPC_URL || "http://127.0.0.1:8545",
    token: {
      nameA: "Local Token A",
      symbolA: "LTA",
      nameB: "Local Token B",
      symbolB: "LTB",
      initialSupply: "1000000",
      decimals: 18,
    },
    pool: {
      volatileFeeBps: 25,
      stableFeeBps: 5,
      supportedPairs: ["volatile"],
    },
    liquidity: {
      initialAmountA: "1000",
      initialAmountB: "1000",
    },
    gasConfig: {},
    modules: {
      staking: true,
      demoTrading: true,
      yieldFarming: true,
      lending: true,
      copyTrading: true,
      nftMarketplace: true,
    },
  },
  localhost: {
    name: "Hardhat Localhost",
    chainId: 31337,
    rpcUrl: process.env.HARDHAT_RPC_URL || "http://127.0.0.1:8545",
    token: {
      nameA: "Local Token A",
      symbolA: "LTA",
      nameB: "Local Token B",
      symbolB: "LTB",
      initialSupply: "1000000",
      decimals: 18,
    },
    pool: {
      volatileFeeBps: 25,
      stableFeeBps: 5,
      supportedPairs: ["volatile"],
    },
    liquidity: {
      initialAmountA: "1000",
      initialAmountB: "1000",
    },
    gasConfig: {},
    modules: {
      staking: true,
      demoTrading: true,
      yieldFarming: true,
      lending: true,
      copyTrading: true,
      nftMarketplace: true,
    },
  },
};

export function getNetworkConfig(networkName: string): NetworkConfig {
  const config = NETWORK_CONFIGS[networkName];
  if (!config) throw new Error(`Network config not found for: ${networkName}`);
  return config;
}

export function getAvailableNetworkNames(): string[] {
  return Object.keys(NETWORK_CONFIGS);
}

export type { NetworkConfig };
