import { execSync } from "child_process";
import { ethers } from "hardhat";
import chalk from "chalk";
import * as fs from "fs";
import * as path from "path";
import { getNetworkConfig, type NetworkConfig } from "../config/network-configs";
import { validateDeploymentArtifacts, printArtifactValidationReport, getDeploymentPlanMetrics, printDeploymentMetrics } from "../utils/artifact-validator";
import {
  validateDeploymentDependencies,
  printDependencyValidationReport,
  printDeploymentPlan,
} from "../utils/dependency-validator";
import { validateSecurityPresets, printSecurityPresetReport } from "../utils/security-presets";
import {
  verifyDeploymentState,
  printVerificationReport,
  saveVerificationReport,
  type VerificationResult,
} from "../utils/deployment-verifier";
import { runDeploymentHealer } from "../../core/deployment/deployment-healer";
import { buildAnalyticsModuleMetadata } from "../utils/module-metadata";
import { loadHydraConfig, validateHydraCoreLock } from "../utils/core-lock-validator";
import { RobustFunder, type FundingOperation } from "../utils/robust-funder";
import { RobustInitializer } from "../utils/robust-initializer";
import { DeploymentValidator } from "../utils/deployment-validator";
import type { FailureType, IFailureEvent } from "../../shared/types";

type ValidationEvent = IFailureEvent & { success: boolean };
const CONFIG_VERSION = "1.0.0";
const MAX_DEPLOYMENT_RETRIES = 2;
const DEPLOYMENT_REPORT_FILE = "deployment-report.json";
let stageLog: (category: string, ...args: any[]) => void = () => {};

const KNOWN_CONTRACT_KEYS = [
  'tokenA',
  'tokenB',
  'factory',
  'router',
  'bridge',
  'pool',
  'faucet',
  'pointsTracker',
  'stakingRewards',
  'mockOracle',
  'dBTC',
  'dETH',
  'dUSDC',
  'dSOL',
  'dBNB',
  'yieldFarm',
  'lendingPool',
  'copyTrading',
  'hydraNFT',
  'hydraMarketplace',
  'incentivesManager',
  'demoTrading',
];

const CRITICAL_CONTRACTS = [
  'tokenA',
  'tokenB', 
  'factory',
  'router'
];

function validateDeploymentStateIntegrity(state: DeploymentState): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  // Check for critical contracts
  for (const contract of CRITICAL_CONTRACTS) {
    if (!state.contracts[contract]) {
      errors.push(`Missing critical contract: ${contract}`);
    }
  }
  
  // Check for valid addresses
  for (const [name, address] of Object.entries(state.contracts)) {
    if (!address || address === "0x0000000000000000000000000000000000000000") {
      errors.push(`Invalid address for contract ${name}: ${address}`);
    }
    // Basic address validation
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
      errors.push(`Malformed address for contract ${name}: ${address}`);
    }
  }
  
  return { valid: errors.length === 0, errors };
}

function validateNetworkConfig(networkName: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  // Check for config.json in deployment directory
  const configPath = path.join(process.cwd(), "deployments", networkName, "config.json");
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
      
      // Validate RPC endpoint
      if (config.rpc) {
        try {
          new URL(config.rpc);
        } catch (e) {
          errors.push(`Invalid RPC endpoint: ${config.rpc}`);
        }
        
        // Check for obviously invalid endpoints
        if (config.rpc.includes("invalid-endpoint") || config.rpc.includes("example.com")) {
          errors.push(`Invalid RPC endpoint detected: ${config.rpc}`);
        }
      }
      
      // Validate chainId
      if (config.chainId && (typeof config.chainId !== "number" || config.chainId <= 0)) {
        errors.push(`Invalid chainId: ${config.chainId}`);
      }
      
    } catch (e) {
      errors.push(`Failed to parse config.json: ${(e as Error).message}`);
    }
  }
  
  return { valid: errors.length === 0, errors };
}

type DeploymentState = {
  network: string;
  timestamp: string;
  deployer: string;
  contracts: Record<string, string>;
  // Optional map of important transaction hashes captured during deployment
  txs?: Record<string, string>;
  // Optional map of contracts that were redeployed during healing
  redeployedContracts?: Record<string, string>;
};

type NetworkDeploymentReport = {
  network: string;
  success: boolean;
  status: string;
  failureType?: FailureType | "UNKNOWN";
  buildWarnings: string[];
  healed: boolean;
  failureEvents: IFailureEvent[];
  deploymentPath: string;
  reportPath: string;
  generatedAt: string;
};

function loadDeployment(deploymentPath: string): DeploymentState | null {
  if (!fs.existsSync(deploymentPath)) return null;
  try {
    const raw = fs.readFileSync(deploymentPath, "utf8");
    return JSON.parse(raw) as DeploymentState;
  } catch (e) {
    return null;
  }
}

function saveDeployment(deploymentPath: string, state: DeploymentState) {
  const dir = path.dirname(deploymentPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(deploymentPath, JSON.stringify(state, null, 2));
}

function getDeploymentReportPath(networkName: string): string {
  return path.join(process.cwd(), "deployments", networkName, DEPLOYMENT_REPORT_FILE);
}

function saveNetworkReport(report: NetworkDeploymentReport) {
  const reportPath = report.reportPath;
  const dir = path.dirname(reportPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
}

function loadNetworkReport(networkName: string): NetworkDeploymentReport | undefined {
  const reportPath = getDeploymentReportPath(networkName);
  if (!fs.existsSync(reportPath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(reportPath, "utf8")) as NetworkDeploymentReport;
  } catch {
    return undefined;
  }
}

function buildHydraConfig(state: DeploymentState, networkConfig: NetworkConfig, existingConfig: any | null = null) {
  const contractAddresses: Record<string, string> = {};
  KNOWN_CONTRACT_KEYS.forEach((key) => {
    contractAddresses[key] = state.contracts[key] || "";
  });

  const coreLocked = existingConfig?.coreLocked === true;
  const corePath = existingConfig?.corePath || (coreLocked ? "contracts/core" : undefined);

  return {
    name: networkConfig.name,
    chain: state.network,
    chainId: networkConfig.chainId,
    network: state.network,
    deployedAt: state.timestamp,
    deployer: state.deployer,
    modules: networkConfig.modules,
    enabledModules: Object.entries(networkConfig.modules)
      .filter(([, enabled]) => enabled)
      .map(([moduleKey]) => moduleKey),
    configVersion: CONFIG_VERSION,
    coreLocked,
    corePath,
    moduleMetadata: buildAnalyticsModuleMetadata(networkConfig.modules),
    tokens: {
      tokenA: networkConfig.token.symbolA || networkConfig.token.nameA,
      tokenB: networkConfig.token.symbolB || networkConfig.token.nameB,
    },
    pool: networkConfig.pool,
    liquidity: networkConfig.liquidity,
    gasConfig: networkConfig.gasConfig,
    contracts: contractAddresses,
    generatedAt: new Date().toISOString(),
  };
}

function classifyFailure(type: FailureType, message: string, details?: any, fatal = false, success = false): ValidationEvent {
  return { type, message, details, fatal, success };
}

function runBuildValidation(): ValidationEvent {
  stageLog('BUILD', chalk.blue.bold('\n🔧 Stage 3: Running deterministic build validation'));
  try {
    execSync('npm run build', { stdio: 'inherit' });
    stageLog('BUILD', chalk.green('✓ npm run build completed successfully'));
    return classifyFailure('BUILD', 'Build validation succeeded', undefined, false, true);
  } catch (error) {
    const message = `Build validation failed: ${(error as Error).message}`;
    stageLog('BUILD', chalk.yellow(`⚠️  ${message}`));
    stageLog('BUILD', chalk.yellow('⚠️  Build failures are developer awareness only and will not trigger deployment healing.'));
    return classifyFailure('BUILD', message, error, false, false);
  }
}

function updateHydraConfig(state: DeploymentState, networkConfig: NetworkConfig, verificationResult?: VerificationResult) {
  const configPath = path.join(process.cwd(), 'hydra.config.json');
  const existingConfig = loadHydraConfig(configPath);
  const config: any = buildHydraConfig(state, networkConfig, existingConfig);
  if (verificationResult) {
    config.verification = verificationResult;
  }
  const frontendConfigPath = path.join(process.cwd(), 'dex-frontend', 'src', 'lib', 'hydra.config.json');
  const frontendTsPath = path.join(process.cwd(), 'dex-frontend', 'src', 'lib', 'hydra.config.ts');

  try {
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    stageLog('CONFIG', chalk.green('✓ Generated deterministic hydra.config.json from deployment state'));

    fs.mkdirSync(path.dirname(frontendConfigPath), { recursive: true });
    fs.writeFileSync(frontendConfigPath, JSON.stringify(config, null, 2));
    stageLog('CONFIG', chalk.green('✓ Overwrote dex-frontend/src/lib/hydra.config.json from root config'));

    writeFrontendWrapper(frontendTsPath);
    stageLog('CONFIG', chalk.green('✓ Updated dex-frontend/src/lib/hydra.config.ts with config wrapper'));

    const rootConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const frontendConfig = JSON.parse(fs.readFileSync(frontendConfigPath, 'utf8'));
    if (stableStringify(rootConfig) !== stableStringify(frontendConfig)) {
      throw classifyFailure('CONFIG', 'Frontend config does not match root hydra.config.json after deterministic regeneration', {
        rootConfigPath: configPath,
        frontendConfigPath,
      }, true);
    }
  } catch (error) {
    if ((error as any)?.type === 'CONFIG') {
      throw error;
    }
    stageLog('CONFIG', chalk.yellow('⚠️  Failed to update hydra.config.json:'), (error as Error).message);
    throw classifyFailure('CONFIG', `Failed to update hydra.config.json: ${(error as Error).message}`, error, true);
  }
}

function stableStringify(value: any): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  }

  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function writeFrontendWrapper(frontendTsPath: string): void {
  const wrapper = `import hydraConfig from './hydra.config.json';\n\nexport default hydraConfig;\n`;
  fs.mkdirSync(path.dirname(frontendTsPath), { recursive: true });
  fs.writeFileSync(frontendTsPath, wrapper, 'utf8');
}

function backupAndRemove(deploymentPath: string) {
  if (!fs.existsSync(deploymentPath)) return null;
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.dirname(deploymentPath);
  const backup = path.join(dir, `rollback-${ts}.json`);
  fs.renameSync(deploymentPath, backup);
  return backup;
}

function parseNetworkNameArg(argv: string[]): string | null {
  const networkNameIndex = argv.findIndex((value) => value === "--network-name");
  if (networkNameIndex !== -1 && argv[networkNameIndex + 1]) {
    return argv[networkNameIndex + 1];
  }
  return process.env.NETWORK_NAME || null;
}

async function main() {
  const args = process.argv.slice(2);
  const resume =
    args.includes("--resume") || process.env.DEPLOY_RESUME === "true";
  const rollback =
    args.includes("--rollback") || process.env.DEPLOY_ROLLBACK === "true";
  const dryRun =
    args.includes("--dry-run") || process.env.DEPLOY_DRY_RUN === "true";

  const networkNameOverride = parseNetworkNameArg(args);
  const [deployer] = await ethers.getSigners();
  const providerNetwork = await ethers.provider.getNetwork();
  const networkName = networkNameOverride || providerNetwork.name;
  const networkConfig = getNetworkConfig(networkName);
  const isLocalNetwork = networkName === "hardhat" || networkName === "localhost";
  const deployGasLimit = isLocalNetwork ? 12000000 : undefined;

  const originalConsoleLog = console.log.bind(console);
  const originalConsoleError = console.error.bind(console);
  stageLog = (category: string, ...args: any[]) => {
    originalConsoleLog(`[Hydra][${networkName}][${category}]`, ...args);
  };
  console.log = (...args: any[]) => {
    originalConsoleLog(`[Hydra][${networkName}][DEPLOY]`, ...args);
  };
  console.error = (...args: any[]) => {
    originalConsoleError(`[Hydra][${networkName}][DEPLOY]`, ...args);
  };
  console.warn = (...args: any[]) => {
    originalConsoleError(`[Hydra][${networkName}][DEPLOY]`, ...args);
  };

  console.log(chalk.blue.bold("🏗️  ARCHITECT DEPLOYMENT ORCHESTRATOR"));
  if (dryRun) {
    console.log(chalk.yellow.bold("🔍 DRY RUN MODE - No contracts will be deployed"));
  }
  console.log(chalk.gray(`Deployer: ${deployer.address}`));
  console.log(chalk.gray(`Network: ${networkName}`));

  // ═══════════════════════════════════════════════════════════
  // INTEGRITY CHECK: Validate all required artifacts exist
  // ═══════════════════════════════════════════════════════════
  const artifactValidation = validateDeploymentArtifacts(networkConfig.modules, process.cwd());
  printArtifactValidationReport(artifactValidation);

  if (!artifactValidation.valid) {
    console.log(chalk.red.bold("\n❌ DEPLOYMENT ABORTED: Missing required artifacts"));
    console.log(chalk.red("Please compile contracts first: npm run compile\n"));
    process.exit(1);
  }

  const rootConfigPath = path.join(process.cwd(), 'hydra.config.json');
  const rootConfig = loadHydraConfig(rootConfigPath);
  const lockedCoreValidation = validateHydraCoreLock(rootConfig, process.cwd());
  if (!lockedCoreValidation.valid) {
    console.log(chalk.red.bold("\n❌ DEPLOYMENT ABORTED: Locked core validation failed"));
    console.log(chalk.red(lockedCoreValidation.errors.join('\n')));
    process.exit(1);
  }

  const dependencyValidation = validateDeploymentDependencies(networkConfig.modules);
  printDependencyValidationReport(dependencyValidation);

  if (!dependencyValidation.valid) {
    console.log(chalk.red.bold("\n❌ DEPLOYMENT ABORTED: Invalid dependency graph"));
    console.log(chalk.red("Please fix module dependencies before deployment.\n"));
    process.exit(1);
  }

  const securityValidation = validateSecurityPresets(networkConfig);
  printSecurityPresetReport(securityValidation);

  if (!securityValidation.valid) {
    process.exit(1);
  }

  const moduleOrder = dependencyValidation.order.filter(
    (node) => !["ERC20Token", "Factory", "Router", "Pool", "CCIPBridge", "Faucet"].includes(node)
  );
  if (moduleOrder.length > 0) {
    console.log(chalk.blue("Computed deployment order:"), moduleOrder.join(" -> "));
  }

  // ═══════════════════════════════════════════════════════════
  // DEPLOYMENT PLAN: Show what will be deployed
  // ═══════════════════════════════════════════════════════════
  printDeploymentPlan(dependencyValidation.order);
  const planMetrics = getDeploymentPlanMetrics(dependencyValidation.order, process.cwd());
  printDeploymentMetrics(planMetrics);

  if (dryRun) {
    console.log(chalk.green.bold("\n✅ DRY RUN COMPLETE"));
    console.log(chalk.green("All validations passed. Contracts are ready for deployment."));
    console.log(chalk.gray("Run without --dry-run to execute the deployment."));
    process.exit(0);
  }

  // ═══════════════════════════════════════════════════════════
  // STATE INTEGRITY CHECK: Validate existing deployment state
  // ═══════════════════════════════════════════════════════════
  if (existing) {
    console.log(chalk.blue.bold("\n🔍 Stage 4: Validating existing deployment state"));
    
    const stateValidation = validateDeploymentStateIntegrity(existing);
    if (!stateValidation.valid) {
      console.log(chalk.red.bold("\n❌ DEPLOYMENT ABORTED: Corrupted deployment state detected"));
      console.log(chalk.red("Errors:"));
      stateValidation.errors.forEach(error => console.log(chalk.red(`  • ${error}`)));
      console.log(chalk.yellow("\n💡 Try running without --resume to start fresh, or fix the deployment.json manually"));
      process.exit(1);
    }
    
    console.log(chalk.green("✓ Deployment state integrity validated"));
  }

  // ═══════════════════════════════════════════════════════════
  // CONFIG VALIDATION: Check for invalid network configuration
  // ═══════════════════════════════════════════════════════════
  console.log(chalk.blue.bold("\n🔍 Stage 5: Validating network configuration"));
  
  const configValidation = validateNetworkConfig(networkName);
  if (!configValidation.valid) {
    console.log(chalk.red.bold("\n❌ DEPLOYMENT ABORTED: Invalid network configuration detected"));
    console.log(chalk.red("Errors:"));
    configValidation.errors.forEach(error => console.log(chalk.red(`  • ${error}`)));
    console.log(chalk.yellow("\n💡 Check your network configuration files"));
    process.exit(1);
  }
  
  console.log(chalk.green("✓ Network configuration validated"));

  let state: DeploymentState;
  if (existing && !resume) {
    const backup = backupAndRemove(deploymentPath);
    console.log(chalk.yellow(`Existing deployment state found at ${deploymentPath}. Backing it up to ${backup} and starting a fresh deployment.`));
    state = {
      network: networkName,
      timestamp: new Date().toISOString(),
      deployer: deployer.address,
      contracts: {},
    };
  } else {
    state = existing || {
      network: networkName,
      timestamp: new Date().toISOString(),
      deployer: deployer.address,
      contracts: {},
    };
  }

  // Helper to persist after every step so --resume can continue
  const persist = () => saveDeployment(deploymentPath, state);

  try {
    // Step 1: Deploy Tokens (or reuse existing)
    console.log(chalk.yellow("\n📦 Step 1: Deploying tokens..."));
    const Token = await ethers.getContractFactory("ERC20Token");

    let tokenAAddr = state.contracts.tokenA;
    if (tokenAAddr && resume) {
      console.log(chalk.gray(`Reusing tokenA at ${tokenAAddr}`));
    } else {
      try {
        const tokenA = await Token.deploy(
          networkConfig.token.nameA,
          networkConfig.token.symbolA,
          ethers.parseUnits(networkConfig.token.initialSupply, networkConfig.token.decimals),
          deployer.address,
          
        );
        const deployTxA = tokenA.deploymentTransaction && tokenA.deploymentTransaction();
        await tokenA.waitForDeployment();
        tokenAAddr = await tokenA.getAddress();
        console.log(chalk.gray("TokenA deployed and initialized with initial supply"));
        state.txs = state.txs || {};
        if (deployTxA && deployTxA.hash) state.txs["tokenA_deploy"] = deployTxA.hash;
        state.contracts.tokenA = tokenAAddr;
        persist();
        console.log(chalk.green(`✓ TokenA deployed at ${tokenAAddr}`));
      } catch (e) {
        console.error(chalk.red("TokenA deployment failed:"), (e as Error).message);
        throw e;
      }
    }

    let tokenBAddr = state.contracts.tokenB;
    if (tokenBAddr && resume) {
      console.log(chalk.gray(`Reusing tokenB at ${tokenBAddr}`));
    } else {
      try {
        const tokenB = await Token.deploy(
          networkConfig.token.nameB,
          networkConfig.token.symbolB,
          ethers.parseUnits(networkConfig.token.initialSupply, networkConfig.token.decimals),
          deployer.address,
          
        );
        const deployTxB = tokenB.deploymentTransaction && tokenB.deploymentTransaction();
        await tokenB.waitForDeployment();
        tokenBAddr = await tokenB.getAddress();
        console.log(chalk.gray("TokenB deployed and initialized with initial supply"));
        state.txs = state.txs || {};
        if (deployTxB && deployTxB.hash) state.txs["tokenB_deploy"] = deployTxB.hash;
        state.contracts.tokenB = tokenBAddr;
        persist();
        console.log(chalk.green(`✓ TokenB deployed at ${tokenBAddr}`));
      } catch (e) {
        console.error(chalk.red("TokenB deployment failed:"), (e as Error).message);
        throw e;
      }
    }

    // Step 2: Deploy DEX Factory
    console.log(chalk.yellow("\n🔄 Step 2: Deploying DEX Factory..."));
    let factoryAddr = state.contracts.factory;
    if (factoryAddr && resume) {
      console.log(chalk.gray(`Reusing factory at ${factoryAddr}`));
    } else {
      const Factory = await ethers.getContractFactory("Factory");
      const factory = await Factory.deploy();
      const deployTxFactory = factory.deploymentTransaction && factory.deploymentTransaction();
      await factory.waitForDeployment();
      factoryAddr = await factory.getAddress();
      state.contracts.factory = factoryAddr;
      if (deployTxFactory && deployTxFactory.hash) {
        state.txs = state.txs || {};
        state.txs["factory_deploy"] = deployTxFactory.hash;
      }
      persist();
      console.log(chalk.green(`✓ Factory deployed at ${factoryAddr}`));
    }

    // Step 2.5: Deploy Router
    console.log(chalk.yellow("\n🧭 Step 2.5: Deploying Router..."));
    let routerAddr = state.contracts.router;
    if (routerAddr && resume) {
      console.log(chalk.gray(`Reusing router at ${routerAddr}`));
    } else {
      try {
        const Router = await ethers.getContractFactory("Router");
        const router = await Router.deploy(factoryAddr, );
        const deployTxRouter = router.deploymentTransaction && router.deploymentTransaction();
        await router.waitForDeployment();
        routerAddr = await router.getAddress();
        console.log(chalk.gray("Router deployed with factory address"));
        state.txs = state.txs || {};
        if (deployTxRouter && deployTxRouter.hash) state.txs["router_deploy"] = deployTxRouter.hash;
        state.contracts.router = routerAddr;
        persist();
        console.log(chalk.green(`✓ Router deployed at ${routerAddr}`));
      } catch (e) {
        console.error(chalk.red("Router deployment failed:"), (e as Error).message);
        throw e;
      }
    }

    // Step 3: Deploy Bridge
    console.log(chalk.yellow("\n🌉 Step 3: Deploying CCIP Bridge..."));
    let bridgeAddr = state.contracts.bridge;
    if (bridgeAddr && resume) {
      console.log(chalk.gray(`Reusing bridge at ${bridgeAddr}`));
    } else {
      try {
        const Bridge = await ethers.getContractFactory("CCIPBridge");
        const bridge = await Bridge.deploy(deployer.address, );
        const deployTxBridge = bridge.deploymentTransaction && bridge.deploymentTransaction();
        await bridge.waitForDeployment();
        bridgeAddr = await bridge.getAddress();
        console.log(chalk.gray("Bridge deployed with deployer as owner"));
        state.txs = state.txs || {};
        if (deployTxBridge && deployTxBridge.hash) state.txs["bridge_deploy"] = deployTxBridge.hash;
        state.contracts.bridge = bridgeAddr;
        persist();
        console.log(chalk.green(`✓ Bridge deployed at ${bridgeAddr}`));
      } catch (e) {
        console.error(chalk.red("Bridge deployment failed:"), (e as Error).message);
        throw e;
      }
    }

    // Create pool and seed liquidity (small amounts)
    console.log(chalk.yellow("\n🌱 Creating pool and seeding liquidity..."));
    const factoryContract = await ethers.getContractAt("Factory", factoryAddr);
    let poolAddr = state.contracts.pool;
    if (poolAddr && resume) {
      console.log(chalk.gray(`Reusing pool at ${poolAddr}`));
    } else {
      try {
        const tx = await factoryContract.createPool(
          state.contracts.tokenA,
          state.contracts.tokenB,
          false,
          networkConfig.pool.volatileFeeBps,
          
        );
        const receipt = await tx.wait();
        console.log(chalk.gray(`createPool tx hash: ${tx.hash}`));
        state.txs = state.txs || {};
        if (tx && tx.hash) state.txs["createPool_tx"] = tx.hash;
      } catch (e) {
        console.error(chalk.red("createPool failed:"), (e as Error).message);
        throw e;
      }
      poolAddr = await factoryContract.getPool(state.contracts.tokenA, state.contracts.tokenB, false);
      state.contracts.pool = poolAddr;
      persist();
    }

    console.log(chalk.gray(`Pool address: ${poolAddr}`));
    const code = await ethers.provider.getCode(poolAddr);
    console.log(chalk.gray(`Pool bytecode length: ${code.length}`));

    // approve router to move tokens for liquidity (skip if resume and already seeded)
    const tokenAContract = await ethers.getContractAt("ERC20Token", state.contracts.tokenA);
    const tokenBContract = await ethers.getContractAt("ERC20Token", state.contracts.tokenB);

    if (!state.contracts._liquiditySeeded) {
      console.log(chalk.gray("Approving router for liquidity tokens..."));
      const approveA = await tokenAContract.approve(
        state.contracts.router,
        ethers.parseUnits(networkConfig.liquidity.initialAmountA, networkConfig.token.decimals),
        
      );
      await approveA.wait();
      const approveB = await tokenBContract.approve(
        state.contracts.router,
        ethers.parseUnits(networkConfig.liquidity.initialAmountB, networkConfig.token.decimals),
        
      );
      await approveB.wait();

      const routerContract = await ethers.getContractAt("Router", state.contracts.router);
      const deadline = Math.floor(Date.now() / 1000) + 60 * 10;
      try {
        const tx2 = await routerContract.addLiquidity(
          state.contracts.tokenA,
          state.contracts.tokenB,
          false,
          ethers.parseUnits(networkConfig.liquidity.initialAmountA, networkConfig.token.decimals),
          ethers.parseUnits(networkConfig.liquidity.initialAmountB, networkConfig.token.decimals),
          0,
          0,
          deployer.address,
          deadline,
          
        );
        await tx2.wait();
        console.log(chalk.gray(`addLiquidity executed via router`));
        state.txs = state.txs || {};
        if (tx2 && tx2.hash) state.txs["addLiquidity_tx"] = tx2.hash;
        state.contracts._liquiditySeeded = "true" as unknown as string;
        persist();
      } catch (e) {
        console.error(chalk.red("addLiquidity failed:"), (e as Error).message);
        // Fallback diagnostic: try direct transfers + pool.addLiquidity
        console.log(chalk.yellow("Attempting direct token transfers to pool and calling pool.addLiquidity for diagnosis..."));
        try {
          const poolContract = await ethers.getContractAt("Pool", poolAddr);
          const txA = await tokenAContract.transfer(poolAddr, ethers.parseUnits("1000", 18));
          await txA.wait();
          const txB = await tokenBContract.transfer(poolAddr, ethers.parseUnits("1000", 18));
          await txB.wait();

          state.txs = state.txs || {};
          if (txA && txA.hash) state.txs["direct_transfer_tokenA"] = txA.hash;
          if (txB && txB.hash) state.txs["direct_transfer_tokenB"] = txB.hash;

          const tx3 = await poolContract.addLiquidity(ethers.parseUnits("1000", 18), ethers.parseUnits("1000", 18), deployer.address, );
          await tx3.wait();
          if (tx3 && tx3.hash) state.txs["pool_addLiquidity_tx"] = tx3.hash;
          console.log(chalk.green("Direct pool.addLiquidity succeeded"));
          state.contracts._liquiditySeeded = "true" as unknown as string;
          persist();
        } catch (e2) {
          console.error(chalk.red("Direct pool.addLiquidity also failed:"), (e2 as Error).message);
          throw e2;
        }
      }
    } else {
      console.log(chalk.gray("Liquidity already seeded; skipping."));
    }

    // Step 6: Deploy Faucet
    console.log(chalk.yellow("\n💰 Step 6: Deploying Faucet..."));
    if (state.contracts.faucet && resume) {
      console.log(chalk.gray(`Reusing Faucet at ${state.contracts.faucet}`));
    } else if (!state.contracts.faucet) {
      try {
        const Faucet = await ethers.getContractFactory("Faucet");
        // Use TokenB as USDC proxy for testnet (for gas reserve checks)
        const faucet = await Faucet.deploy(
          state.contracts.tokenA,
          state.contracts.tokenB,
          state.contracts.tokenB, // Use TokenB as USDC proxy
          
        );
        await faucet.waitForDeployment();
        state.contracts.faucet = await faucet.getAddress();
        persist();
        
        console.log(chalk.green(`✓ Faucet deployed at ${state.contracts.faucet}`));
      } catch (e) {
        throw new Error(`Faucet deployment failed: ${(e as Error).message}`);
      }
    }

    // Step 7+: Module deployment (only if module support is enabled)
    if (Object.values(networkConfig.modules).some((v) => v)) {
      // Step 7: Deploy PointsTracker
      console.log(chalk.yellow("\n📊 Step 7: Deploying PointsTracker..."));
      if (state.contracts.pointsTracker && resume) {
        console.log(chalk.gray(`Reusing PointsTracker at ${state.contracts.pointsTracker}`));
      } else if (!state.contracts.pointsTracker) {
        try {
          const PointsTracker = await ethers.getContractFactory("PointsTracker");
          const pt = await PointsTracker.deploy(deployer.address, );
          await pt.waitForDeployment();
          state.contracts.pointsTracker = await pt.getAddress();
          persist();
          console.log(chalk.green(`✓ PointsTracker deployed at ${state.contracts.pointsTracker}`));
        } catch (e) {
          throw new Error(`PointsTracker deployment failed: ${(e as Error).message}`);
        }
      } else {
        console.log(chalk.gray("PointsTracker already deployed; skipping."));
      }

      // Step 8: Deploy StakingRewards if module enabled
      if (networkConfig.modules.staking) {
        console.log(chalk.yellow("\n🏅 Step 8: Deploying StakingRewards..."));
        if (state.contracts.stakingRewards && resume) {
          console.log(chalk.gray(`Reusing StakingRewards at ${state.contracts.stakingRewards}`));
        } else if (!state.contracts.stakingRewards) {
          try {
            const StakingRewards = await ethers.getContractFactory("StakingRewards");
            const sr = await StakingRewards.deploy(
              state.contracts.tokenA,
              state.contracts.tokenB,
              ethers.parseEther("1000"),
              deployer.address,
              
            );
            await sr.waitForDeployment();
            state.contracts.stakingRewards = await sr.getAddress();
            persist();
            console.log(chalk.green(`✓ StakingRewards deployed at ${state.contracts.stakingRewards}`));
          } catch (e) {
            throw new Error(`StakingRewards deployment failed: ${(e as Error).message}`);
          }
        } else {
          console.log(chalk.gray("StakingRewards already deployed; skipping."));
        }
      } else {
        console.log(chalk.gray("Staking module disabled; skipping StakingRewards deployment."));
      }

      // Step 9: Deploy MockOracle (demoTrading or lending enabled)
      if (networkConfig.modules.demoTrading || networkConfig.modules.lending) {
        console.log(chalk.yellow("\n🔮 Step 9: Deploying MockOracle..."));
        if (state.contracts.mockOracle && resume) {
          console.log(chalk.gray(`Reusing MockOracle at ${state.contracts.mockOracle}`));
        } else {
          try {
            const dBTC = ethers.getAddress("0x0000000000000000000000000000000000000001");
            const dETH = ethers.getAddress("0x0000000000000000000000000000000000000002");
            const dUSDC = ethers.getAddress("0x0000000000000000000000000000000000000003");
            const dSOL = ethers.getAddress("0x0000000000000000000000000000000000000004");
            const dBNB = ethers.getAddress("0x0000000000000000000000000000000000000005");

            const MockOracle = await ethers.getContractFactory("MockOracle");
            const oracle = await MockOracle.deploy(deployer.address, );
            await oracle.waitForDeployment();
            state.contracts.mockOracle = await oracle.getAddress();
            persist();

            await oracle.addAsset(dBTC, "dBTC", BigInt("6500000000000"), );
            await oracle.addAsset(dETH, "dETH", BigInt("350000000000"), );
            await oracle.addAsset(dUSDC, "dUSDC", BigInt("100000000"), );
            await oracle.addAsset(dSOL, "dSOL", BigInt("15000000000"), );
            await oracle.addAsset(dBNB, "dBNB", BigInt("60000000000"), );

            await oracle.addAsset(state.contracts.tokenA, "TokenA", BigInt("100000000"), );
            await oracle.addAsset(state.contracts.tokenB, "TokenB", BigInt("100000000"), );

            state.contracts.dBTC = dBTC;
            state.contracts.dETH = dETH;
            state.contracts.dUSDC = dUSDC;
            state.contracts.dSOL = dSOL;
            state.contracts.dBNB = dBNB;
            persist();

            console.log(chalk.green(`✓ MockOracle deployed at ${state.contracts.mockOracle}`));
          } catch (e) {
            throw new Error(`MockOracle deployment failed: ${(e as Error).message}`);
          }
        }
      } else {
        console.log(chalk.gray("DemoTrading and Lending modules disabled; skipping MockOracle deployment."));
      }

      // Step 10: Deploy IncentivesManager if DemoTrading enabled
      if (networkConfig.modules.demoTrading) {
        console.log(chalk.yellow("\n💡 Step 10: Deploying IncentivesManager..."));
        if (state.contracts.incentivesManager && resume) {
          console.log(chalk.gray(`Reusing IncentivesManager at ${state.contracts.incentivesManager}`));
        } else {
          try {
            const IncentivesManager = await ethers.getContractFactory("IncentivesManager");
            const im = await IncentivesManager.deploy(
              state.contracts.mockOracle,
              state.contracts.pointsTracker,
              deployer.address,
              
            );
            await im.waitForDeployment();
            state.contracts.incentivesManager = await im.getAddress();
            persist();
            console.log(chalk.green(`✓ IncentivesManager deployed at ${state.contracts.incentivesManager}`));
          } catch (e) {
            throw new Error(`IncentivesManager deployment failed: ${(e as Error).message}`);
          }
        }
      }

      // Step 11: Deploy DemoTrading if enabled
      if (networkConfig.modules.demoTrading) {
        console.log(chalk.yellow("\n💹 Step 11: Deploying DemoTrading..."));
        let dt;
        if (state.contracts.demoTrading && resume) {
          console.log(chalk.gray(`Reusing DemoTrading at ${state.contracts.demoTrading}`));
          dt = await ethers.getContractAt("DemoTrading", state.contracts.demoTrading);
        } else {
          try {
            const DemoTrading = await ethers.getContractFactory("DemoTrading");
            dt = await DemoTrading.deploy(
              state.contracts.tokenA,
              state.contracts.tokenB,
              state.contracts.mockOracle,
              state.contracts.pointsTracker,
              state.contracts.incentivesManager,
              deployer.address,
              
            );
            await dt.waitForDeployment();
            state.contracts.demoTrading = await dt.getAddress();
            persist();
          } catch (e) {
            throw new Error(`DemoTrading deployment failed: ${(e as Error).message}`);
          }
        }

        try {
          const im = await ethers.getContractAt("IncentivesManager", state.contracts.incentivesManager);
          await im.setDemoTrading(state.contracts.demoTrading, );
          await dt.setIncentivesManager(state.contracts.incentivesManager, );

          const demoAssets = [state.contracts.dBTC!, state.contracts.dETH!, state.contracts.dUSDC!, state.contracts.dSOL!, state.contracts.dBNB!];
          for (const assetAddr of demoAssets) {
            try {
              await dt.addDemoAsset(assetAddr, );
            } catch (assetErr) {
              console.log(chalk.yellow(`⚠️  Failed to add demo asset ${assetAddr}: ${(assetErr as Error).message}`));
            }
          }

          persist();
        } catch (e) {
          throw new Error(`DemoTrading initialization failed: ${(e as Error).message}`);
        }
      } else {
        console.log(chalk.gray("DemoTrading module disabled; skipping DemoTrading deployment."));
      }

      // Step 11: Deploy YieldFarm if enabled
      if (networkConfig.modules.yieldFarming) {
        console.log(chalk.yellow("\n🌾 Step 11: Deploying YieldFarm..."));
        if (state.contracts.yieldFarm && resume) {
          console.log(chalk.gray(`Reusing YieldFarm at ${state.contracts.yieldFarm}`));
        } else {
          try {
            const YieldFarm = await ethers.getContractFactory("YieldFarm");
            const yf = await YieldFarm.deploy(
              state.contracts.pool,
              state.contracts.tokenB,
              ethers.parseEther("500"),
              deployer.address,
              
            );
            await yf.waitForDeployment();
            state.contracts.yieldFarm = await yf.getAddress();
            persist();
          } catch (e) {
            throw new Error(`YieldFarm deployment failed: ${(e as Error).message}`)
          }
        }
      } else {
        console.log(chalk.gray("YieldFarming module disabled; skipping YieldFarm deployment."));
      }

      // Step 12: Deploy LendingPool if enabled
      if (networkConfig.modules.lending) {
        console.log(chalk.yellow("\n💰 Step 12: Deploying LendingPool..."));
        if (state.contracts.lendingPool && resume) {
          console.log(chalk.gray(`Reusing LendingPool at ${state.contracts.lendingPool}`));
        } else {
          try {
            const LendingPool = await ethers.getContractFactory("LendingPool");
            const lp = await LendingPool.deploy(
              state.contracts.tokenA,
              state.contracts.tokenB,
              state.contracts.mockOracle,
              deployer.address,
              
            );
            await lp.waitForDeployment();
            state.contracts.lendingPool = await lp.getAddress();
            persist();
            console.log(chalk.green(`✓ LendingPool deployed at ${state.contracts.lendingPool}`));
          } catch (e) {
            throw new Error(`LendingPool deployment failed: ${(e as Error).message}`);
          }
        }
      } else {
        console.log(chalk.gray("Lending module disabled; skipping LendingPool deployment."));
      }

      // Step 13: Deploy CopyTrading if enabled
      if (networkConfig.modules.copyTrading) {
        console.log(chalk.yellow("\n📈 Step 13: Deploying CopyTrading..."));
        if (state.contracts.copyTrading && resume) {
          console.log(chalk.gray(`Reusing CopyTrading at ${state.contracts.copyTrading}`));
        } else {
          try {
            const CopyTrading = await ethers.getContractFactory("CopyTrading");
            const ct = await CopyTrading.deploy(
              state.contracts.tokenA,
              state.contracts.tokenB,
              state.contracts.pointsTracker,
              deployer.address,
              deployer.address,
              
            );
            await ct.waitForDeployment();
            state.contracts.copyTrading = await ct.getAddress();
            persist();
          } catch (e) {
            throw new Error(`CopyTrading deployment failed: ${(e as Error).message}`)
          }
        }
      } else {
        console.log(chalk.gray("CopyTrading module disabled; skipping CopyTrading deployment."));
      }

      // Step 14: Deploy HydraNFT + HydraMarketplace if enabled
      if (networkConfig.modules.nftMarketplace) {
        console.log(chalk.yellow("\n🎨 Step 14: Deploying HydraNFT + HydraMarketplace..."));
        if (state.contracts.hydraNFT && state.contracts.hydraMarketplace && resume) {
          console.log(chalk.gray(`Reusing HydraNFT at ${state.contracts.hydraNFT}`));
          console.log(chalk.gray(`Reusing HydraMarketplace at ${state.contracts.hydraMarketplace}`));
          try {
            const hydraNFT = await ethers.getContractAt("HydraNFT", state.contracts.hydraNFT);
            const isAuthorized = await hydraNFT.authorisedMinters(state.contracts.hydraMarketplace);
            if (!isAuthorized) {
              console.log(chalk.yellow("⚠️  HydraMarketplace is not currently authorized as HydraNFT minter. Re-authorizing..."));
              const tx = await hydraNFT.setMinter(state.contracts.hydraMarketplace, true, deployGasLimit ? { gasLimit: deployGasLimit } : {});
              await tx.wait();
              console.log(chalk.green("✓ HydraMarketplace re-authorized as HydraNFT minter"));
              persist();
            } else {
              console.log(chalk.green("✓ HydraMarketplace already authorized as HydraNFT minter"));
            }
          } catch (e) {
            console.log(chalk.yellow(`⚠️  Failed to validate existing NFT minter authorization: ${(e as Error).message}`));
            console.log(chalk.yellow("⚠️  Continuing deployment, initialization will attempt to fix authorization if needed."));
          }
        } else {
          try {
            const HydraNFT = await ethers.getContractFactory("HydraNFT");
            const nft = await HydraNFT.deploy(deployer.address, );
            await nft.waitForDeployment();
            state.contracts.hydraNFT = await nft.getAddress();
            persist();

            const HydraMarketplace = await ethers.getContractFactory("HydraMarketplace");
            const mp = await HydraMarketplace.deploy(
              state.contracts.tokenA,
              state.contracts.tokenB,
              state.contracts.hydraNFT,
              state.contracts.pointsTracker,
              deployer.address,
              deployer.address,
              
            );
            await mp.waitForDeployment();
            state.contracts.hydraMarketplace = await mp.getAddress();
            persist();

            const tx = await nft.setMinter(state.contracts.hydraMarketplace, true, deployGasLimit ? { gasLimit: deployGasLimit } : {});
            await tx.wait();
            console.log(chalk.green("✓ HydraMarketplace authorized as HydraNFT minter"));
            persist();
          } catch (e) {
            throw new Error(`NFT Marketplace deployment failed: ${(e as Error).message}`);
          }
        }
      } else {
        console.log(chalk.gray("NFT Marketplace module disabled; skipping HydraNFT/HydraMarketplace deployment."));
      }

      console.log(chalk.blue.bold("\n=== MODULE DEPLOYMENT SUMMARY ==="));
      console.log("Faucet:           ", state.contracts.faucet);
      console.log("PointsTracker:    ", state.contracts.pointsTracker);
      console.log("StakingRewards:   ", state.contracts.stakingRewards);
      console.log("MockOracle:       ", state.contracts.mockOracle);
      console.log("DemoTrading:      ", state.contracts.demoTrading);
      console.log("YieldFarm:        ", state.contracts.yieldFarm);
      console.log("LendingPool:      ", state.contracts.lendingPool);
      console.log("CopyTrading:      ", state.contracts.copyTrading);
      console.log("HydraNFT:         ", state.contracts.hydraNFT);
      console.log("HydraMarketplace: ", state.contracts.hydraMarketplace);
    } else {
      console.log(chalk.gray("No modules enabled; skipping module deployment steps."));
    }

    // ═══════════════════════════════════════════════════════════
    // ROBUST FUNDING: Centralized funding with retry logic
    // ═══════════════════════════════════════════════════════════
    console.log(chalk.yellow.bold("\n💰 ROBUST FUNDING PHASE"));
    const funder = new RobustFunder(deployer);

    const fundingOperations: FundingOperation[] = [];

    // Faucet funding
    if (state.contracts.faucet) {
      fundingOperations.push(
        {
          contractAddress: state.contracts.faucet,
          contractName: "Faucet",
          tokenAddress: state.contracts.tokenA,
          amount: "100000",
          description: "Faucet TokenA reserves"
        },
        {
          contractAddress: state.contracts.faucet,
          contractName: "Faucet",
          tokenAddress: state.contracts.tokenB,
          amount: "100000",
          description: "Faucet TokenB reserves"
        }
      );
    }

    // StakingRewards funding
    if (state.contracts.stakingRewards) {
      fundingOperations.push({
        contractAddress: state.contracts.stakingRewards,
        contractName: "StakingRewards",
        tokenAddress: state.contracts.tokenB,
        amount: "10000",
        description: "StakingRewards TokenB rewards"
      });
    }

    // DemoTrading funding
    if (state.contracts.demoTrading) {
      fundingOperations.push({
        contractAddress: state.contracts.demoTrading,
        contractName: "DemoTrading",
        tokenAddress: state.contracts.tokenB,
        amount: "50000",
        description: "DemoTrading TokenB reward reserve"
      });
    }

    // YieldFarm funding
    if (state.contracts.yieldFarm) {
      fundingOperations.push({
        contractAddress: state.contracts.yieldFarm,
        contractName: "YieldFarm",
        tokenAddress: state.contracts.tokenB,
        amount: "10000",
        description: "YieldFarm TokenB rewards"
      });
    }

    // CopyTrading funding
    if (state.contracts.copyTrading) {
      fundingOperations.push({
        contractAddress: state.contracts.copyTrading,
        contractName: "CopyTrading",
        tokenAddress: state.contracts.tokenB,
        amount: "10000",
        description: "CopyTrading TokenB reward reserve"
      });
    }

    if (fundingOperations.length > 0) {
      const fundingResults = await funder.safeFund(fundingOperations, 3, 2000);

      const successfulFunds = fundingResults.filter(r => r.success).length;
      const failedFunds = fundingResults.filter(r => !r.success).length;

      if (failedFunds > 0) {
        console.log(chalk.red.bold(`❌ ${failedFunds}/${fundingOperations.length} funding operations failed`));
        for (const result of fundingResults.filter(r => !r.success)) {
          console.log(chalk.red(`   ${result.error}`));
        }
        throw new Error(`${failedFunds} funding operations failed - deployment cannot continue safely`);
      } else {
        console.log(chalk.green.bold(`✅ All ${successfulFunds} funding operations completed successfully`));
      }
    } else {
      console.log(chalk.gray("No contracts require funding"));
    }

    // ═══════════════════════════════════════════════════════════
    // ROBUST INITIALIZATION: Post-deployment wiring
    // ═══════════════════════════════════════════════════════════
    console.log(chalk.yellow.bold("\n🔧 ROBUST INITIALIZATION PHASE"));
    const initializer = new RobustInitializer(deployer);
    const initResult = await initializer.executeInitialization(state.contracts);

    if (!initResult.success) {
      console.log(chalk.red.bold("❌ INITIALIZATION FAILED"));
      console.log(chalk.red("Failed steps:"));
      for (const failed of initResult.failedSteps) {
        console.log(chalk.red(`  - ${failed.step}: ${failed.error}`));
      }
      throw new Error("Post-deployment initialization failed - deployment cannot continue safely");
    }

    console.log(chalk.green.bold(`✅ ${initResult.completedSteps.length} initialization steps completed successfully`));

    // ═══════════════════════════════════════════════════════════
    // DEPLOYMENT VALIDATION: Verify everything works
    // ═══════════════════════════════════════════════════════════
    console.log(chalk.yellow.bold("\n🔍 DEPLOYMENT VALIDATION PHASE"));
    const validator = new DeploymentValidator(deployer);
    const validationResult = await validator.validateDeployment(state.contracts);

    if (!validationResult.valid) {
      console.log(chalk.red.bold(`❌ DEPLOYMENT VALIDATION FAILED: ${validationResult.summary.errors} errors`));

      console.log(chalk.red("\nValidation Issues:"));
      for (const issue of validationResult.issues.filter(i => i.severity === "error")) {
        console.log(chalk.red(`  ${issue.component}: ${issue.message}`));
        if (issue.suggestion) {
          console.log(chalk.yellow(`    Suggestion: ${issue.suggestion}`));
        }
      }

      if (validationResult.summary.warnings > 0) {
        console.log(chalk.yellow(`\nWarnings (${validationResult.summary.warnings}):`));
        for (const issue of validationResult.issues.filter(i => i.severity === "warning")) {
          console.log(chalk.yellow(`  ${issue.component}: ${issue.message}`));
        }
      }

      throw new Error(`Deployment validation failed with ${validationResult.summary.errors} errors`);
    }

    console.log(chalk.green.bold(`✅ DEPLOYMENT VALIDATION PASSED`));
    console.log(chalk.gray(`Validated ${validationResult.summary.validatedContracts} contracts with ${validationResult.summary.warnings} warnings`));

    // Finalize
    state.timestamp = new Date().toISOString();
    saveDeployment(deploymentPath, state);

    // Run healing on deployment outputs before writing final config and verifying state
    state = await runDeploymentHealer(networkName, state, networkConfig, stageLog);

    // Force deterministic root/frontend config regeneration from the authoritative deployment state
    updateHydraConfig(state, networkConfig);

    const verificationResult = await verifyDeploymentState(state, networkConfig);
    updateHydraConfig(state, networkConfig, verificationResult);

    const reportPath = saveVerificationReport(verificationResult, path.dirname(deploymentPath));
    printVerificationReport(verificationResult);

    if (!verificationResult.valid) {
      console.log(chalk.red.bold("\n❌ Deployment verification failed."));
      console.log(chalk.red(`Verification report saved to: ${reportPath}`));
      process.exit(1);
    }

    const buildResult = runBuildValidation();
    if (!buildResult.success) {
      console.log(chalk.gray('Build validation completed as awareness-only validation. Deployment health is not affected.'));
    }

    const networkReport: NetworkDeploymentReport = {
      network: networkName,
      success: true,
      status: state.redeployedContracts && Object.keys(state.redeployedContracts).length > 0 ? "SUCCESS (HEALED)" : "SUCCESS",
      failureType: undefined,
      buildWarnings: buildResult.success ? [] : [buildResult.message],
      healed: Boolean(state.redeployedContracts && Object.keys(state.redeployedContracts).length > 0),
      failureEvents: buildResult.success ? [] : [buildResult],
      deploymentPath,
      reportPath: getDeploymentReportPath(networkName),
      generatedAt: new Date().toISOString(),
    };
    saveNetworkReport(networkReport);

    console.log(chalk.green.bold("\n✅ All deployments successful!"));
    console.log(chalk.gray(`Deployment info saved to: ${deploymentPath}`));
    console.log(chalk.gray(`Hydra config updated with deployed addresses`));
    console.log(chalk.gray(`Verification report saved to: ${reportPath}`));

    // Print deployment metadata
    console.log(chalk.blue.bold("\n📊 DEPLOYMENT METADATA"));
    console.log(`Network: ${state.network}`);
    console.log(`Deployer: ${state.deployer}`);
    console.log(`Timestamp: ${state.timestamp}`);
    console.log(`Contracts Deployed: ${Object.keys(state.contracts).length}`);
    if (state.txs) {
      console.log(`Transactions Recorded: ${Object.keys(state.txs).length}`);
    }
    console.log(`Config Version: ${CONFIG_VERSION}`);
    console.log(`Modules Enabled: ${Object.entries(networkConfig.modules).filter(([, enabled]) => enabled).map(([key]) => key).join(', ') || 'None'}`);
  } catch (error) {
    const failureType = (error && typeof error === 'object' && 'type' in error) ? (error as any).type as FailureType : 'DEPLOYMENT';
    const failureNetwork = networkName || parseNetworkNameArg(process.argv.slice(2)) || "unknown";
    const reportPath = getDeploymentReportPath(failureNetwork);
    const deploymentPath = path.join(process.cwd(), "deployments", failureNetwork, "deployment.json");
    const networkReport: NetworkDeploymentReport = {
      network: failureNetwork,
      success: false,
      status: `FAILED (${failureType})`,
      failureType,
      buildWarnings: [],
      healed: false,
      failureEvents: [
        {
          type: failureType,
          message: formatFailure(error),
          fatal: true,
        },
      ],
      deploymentPath,
      reportPath,
      generatedAt: new Date().toISOString(),
    };
    try {
      saveNetworkReport(networkReport);
    } catch {
      // ignore report save failure
    }

    console.error(chalk.red.bold("\n❌ Deployment failed!"));
    console.error(chalk.red((error as Error).message));
    process.exit(1);
  }
}

function formatFailure(error: unknown): string {
  if (error && typeof error === 'object' && 'type' in error && 'message' in error) {
    const typed = error as IFailureEvent;
    return `[${typed.type}] ${typed.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

main().catch((error) => {
  const failureType = (error && typeof error === 'object' && 'type' in error) ? (error as any).type as FailureType : 'DEPLOYMENT';
  const reportPath = getDeploymentReportPath(parseNetworkNameArg(process.argv.slice(2)) || "unknown");
  const finalReport: NetworkDeploymentReport = {
    network: parseNetworkNameArg(process.argv.slice(2)) || "unknown",
    success: false,
    status: `FAILED (${failureType})`,
    failureType,
    buildWarnings: [],
    healed: false,
    failureEvents: [
      {
        type: failureType,
        message: formatFailure(error),
        fatal: true,
      },
    ],
    deploymentPath: path.join(__dirname, `../../deployments/${parseNetworkNameArg(process.argv.slice(2)) || "unknown"}/deployment.json`),
    reportPath,
    generatedAt: new Date().toISOString(),
  };

  try {
    saveNetworkReport(finalReport);
  } catch {
    // ignore report save failures during final abort
  }

  console.error(chalk.red.bold('\n❌ Deployment failed!'));
  console.error(chalk.red(formatFailure(error)));
  process.exit(1);
});
