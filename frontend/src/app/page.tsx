'use client';

import { useMemo, useState, useEffect } from 'react';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import dynamic from 'next/dynamic';
import { useChainId, useSwitchChain, useAccount } from 'wagmi';
import { deployments, defaultNetwork } from '../lib/deployments';
import hydraConfig from '../lib/hydra.config.json';
import { ComprehensiveDashboard, useDashboard } from '../features/analytics';

const loadFeature = async (promise: Promise<any>, exportName: string) =>
  promise.then((mod) => (mod as any).default || (mod as any)[exportName]);

// Core imports (always included)
const Swap = dynamic<any>(() => loadFeature(import('../features/swap/Swap'), 'Swap'), { ssr: false });
const Liquidity = dynamic<any>(() => loadFeature(import('../features/liquidity/Liquidity'), 'Liquidity'), { ssr: false });
const Bridge = dynamic<any>(() => loadFeature(import('../features/bridge/Bridge'), 'Bridge'), { ssr: false });
const Faucet = dynamic<any>(() => loadFeature(import('../features/faucet/Faucet'), 'Faucet'), { ssr: false });

// Module imports (conditionally included)


export default function Home() {
  const [activeNetwork, setActiveNetwork] = useState(defaultNetwork);
  const [activeTab, setActiveTab] = useState<'swap' | 'liquidity' | 'bridge' | 'faucet' | 'analytics'>('analytics');
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();
  const { address: userAddress, isConnected } = useAccount();
  const { initializeDashboard } = useDashboard();

  const networkList = useMemo(() => Object.keys(deployments), []);
  const deployment = deployments[activeNetwork as keyof typeof deployments];
  const contracts = deployment?.contracts || {};
  const runtimeContracts = {
    ...contracts,
    ...(hydraConfig?.contracts || {})
  };

  const {
    tokenA = '',
    tokenB = '',
    router = '',
    bridge = '',
    faucet = '',
    pointsTracker = '',
    demoTrading = '',
    lendingPool = '',
    stakingRewards = '',
    yieldFarm = '',
    copyTrading = '',
    hydraNFT = '',
    hydraMarketplace = ''
  } = runtimeContracts;

  const enabledModules = Array.isArray(hydraConfig?.enabledModules)
    ? hydraConfig.enabledModules
    : Object.entries(hydraConfig?.modules || {})
        .filter(([, enabled]) => enabled)
        .map(([moduleKey]) => moduleKey);

  // Best-effort chain match by chainId when available.
  const chainMatch = true;

  // Initialize dashboard when user connects
  useEffect(() => {
    if (!isConnected || !userAddress) return;

    const contractAddresses: Record<string, any> = {
      provider: { connection: { url: 'https://rpc.testnet.arc.network' } }
    };

    if (pointsTracker) contractAddresses.pointsTracker = { address: pointsTracker };
    if (faucet) contractAddresses.faucet = { address: faucet };
    if (demoTrading) contractAddresses.demoTrading = { address: demoTrading };

    initializeDashboard(userAddress, contractAddresses);
  }, [isConnected, userAddress, pointsTracker, faucet, demoTrading, initializeDashboard]);

  const handleNetworkChange = (newNetwork: string) => {
    setActiveNetwork(newNetwork);
    // Attempt to switch chain if available (not included in generated deployments currently)
    const targetChainId = undefined;
    if (targetChainId && switchChain) {
      switchChain({ chainId: targetChainId });
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-between p-6 gap-8">
      <div className="w-full max-w-7xl">
        <header className="flex flex-col items-start gap-4">
          <h1 className="text-4xl font-bold">Hydra DEX</h1>
          <div className="flex flex-wrap gap-3 items-center">
            <label htmlFor="network" className="font-semibold">
              Select deployment:
            </label>
            <select
              id="network"
              value={activeNetwork}
              onChange={(e) => handleNetworkChange(e.target.value)}
              className="border rounded px-2 py-1"
            >
              {networkList.map((net) => (
                <option key={net} value={net}>
                  {net}
                </option>
              ))}
            </select>
            <ConnectButton />
            {!chainMatch && (
              <div className="text-sm text-yellow-800 bg-yellow-100 p-2 rounded">
                Please switch wallet to the network of the selected deployment.
              </div>
            )}
          </div>
        </header>

        <section className="mt-4">
          <h2 className="text-xl font-semibold">Deployment Info</h2>
          <p>Network: {deployment.network}</p>
          <p>Deployer: {deployment.deployer}</p>
          <p>Timestamp: {deployment.timestamp}</p>
          <p>Modules: {enabledModules.length ? enabledModules.join(', ') : 'Core only'}</p>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {Object.entries(runtimeContracts)
              .filter(([name]) => !name.startsWith('_'))
              .map(([name, address]) => (
                <li key={name} className="text-sm border p-2 rounded">
                  <div className="font-semibold">{name}</div>
                  <div className="text-xs break-all">{typeof address === 'string' ? address : String(address)}</div>
                </li>
              ))}
          </ul>
        </section>

        <div className="mt-8">
          <div className="flex flex-wrap gap-2 mb-4">
            {[
              { key: 'swap', label: '🔄 Swap', emoji: '🔄' },
              { key: 'liquidity', label: '💧 Liquidity', emoji: '💧' },
              { key: 'bridge', label: '🌉 Bridge', emoji: '🌉' },
              { key: 'faucet', label: '🚰 Faucet', emoji: '🚰' },
              
              { key: 'analytics', label: '📊 Analytics', emoji: '📊' }
            ].map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  className={`px-3 py-2 rounded text-sm ${active ? 'bg-blue-600 text-white' : 'bg-white border text-gray-800'} whitespace-nowrap`}
                  onClick={() => setActiveTab(tab.key as any)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {activeTab === 'swap' && <Swap routerAddress={router} tokenA={tokenA} tokenB={tokenB} network={activeNetwork} />}
            {activeTab === 'liquidity' && <Liquidity routerAddress={router} tokenA={tokenA} tokenB={tokenB} />}
            {activeTab === 'bridge' && <Bridge bridgeAddress={bridge} defaultToken={tokenA || tokenB} />}
            {activeTab === 'faucet' && <Faucet faucetAddress={faucet} tokenA={tokenA} tokenB={tokenB} />}
            
            {activeTab === 'analytics' && (
              <div className="md:col-span-2">
                <ComprehensiveDashboard />
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}