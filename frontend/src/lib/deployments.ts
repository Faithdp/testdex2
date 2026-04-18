// Auto-generated deployment data - DO NOT EDIT MANUALLY
export const deployments: Record<string, any> = {
  hardhat: {
  "network": "hardhat",
  "timestamp": "2026-03-27T06:26:47.593Z",
  "deployer": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "contracts": {
    "tokenA": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    "tokenB": "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
    "factory": "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
    "router": "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
    "bridge": "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
    "pool": "0x75537828f2ce51be7289709686A69CbFDbB714F1",
    "_liquiditySeeded": "true",
    "faucet": "0x8A791620dd6260079BF849Dc5567aDC3F2FdC318",
    "pointsTracker": "0x9A676e781A523b5d0C0e43731313A708CB607508",
    "stakingRewards": "0x0165878A594ca255338adfa4d48449f69242Eb8F",
    "mockOracle": "0x8A791620dd6260079BF849Dc5567aDC3F2FdC318",
    "dBTC": "0x0000000000000000000000000000000000000001",
    "dETH": "0x0000000000000000000000000000000000000002",
    "dUSDC": "0x0000000000000000000000000000000000000003",
    "dSOL": "0x0000000000000000000000000000000000000004",
    "dBNB": "0x0000000000000000000000000000000000000005",
    "demoTrading": "0x9A9f2CCfdE556A7E9Ff0848998Aa4a0CFD8863AE",
    "yieldFarm": "0x7a2088a1bFc9d81c55368AE168C2C02570cB814F",
    "lendingPool": "0x67d269191c92Caf3cD7723F116c85e6E9bf55933",
    "copyTrading": "0xE6E340D132b5f46d1e472DebcD681B2aBc16e57E",
    "hydraNFT": "0xa82fF9aFd8f496c3d6ac40E2a0F282E47488CFc9",
    "hydraMarketplace": "0x1613beB3B2C4f22Ee086B2b38C1476A3cE7f78E8"
  },
  "txs": {
    "tokenA_deploy": "0xa287876e70988d5389965f4bc95bf40b8322be1c430fed4f57273c3cef3886c8",
    "tokenB_deploy": "0x7f1da4b67dccfd1340525f527c4836e265aac33f25dd170eeee0183159dbc4d3",
    "factory_deploy": "0x107bccbcf8220e6ed5a96412f3c691d2c9586aec901f2677e65dd788335aa118",
    "router_deploy": "0xe9eca3e541ba78d0496b2a3638cc7b24884d8507b526f029098faf2998a98657",
    "bridge_deploy": "0x9f1e786e1bd2b676badb6498068528d46c010a18f74f16ed31c66687b09965ee",
    "createPool_tx": "0x5a4299cbbc093527f21d9b501baf8d83ce4a549a2f58ec57f37e00edf52aeb52",
    "addLiquidity_tx": "0xbd4fa5b1126636a4aa412f21ce0895f1916b0385c878be903a6aefc7fbc39f66"
  }
}
};

export const defaultNetwork = 'hardhat';

export const getDeployment = (networkName: string = defaultNetwork) => {
  return deployments[networkName] || null;
};

export const getContractAddress = (contractName: string, networkName: string = defaultNetwork) => {
  const networkDeployment = getDeployment(networkName);
  return networkDeployment?.[contractName] || null;
};
