import { useState } from 'react';
import { useLiquidity } from './useLiquidity';
import routerAbi from '../../contracts/abis/dex/Router.sol/Router.json';

type LiquidityProps = {
  routerAddress: string;
  tokenA: string;
  tokenB: string;
};

export default function Liquidity({ routerAddress, tokenA, tokenB }: LiquidityProps) {
  const [selectedTokenA, setSelectedTokenA] = useState(tokenA || '');
  const [selectedTokenB, setSelectedTokenB] = useState(tokenB || '');
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const { addLiquidity, txStatus } = useLiquidity(routerAddress, routerAbi);

  const canAdd = Boolean(selectedTokenA && selectedTokenB && amountA && amountB && selectedTokenA !== selectedTokenB);

  return (
    <div className="p-6 bg-white rounded shadow w-full max-w-md">
      <h2 className="text-2xl font-bold mb-4">Add Liquidity</h2>
      <div className="mb-2">
        <input
          className="border p-2 w-full"
          placeholder="Token A Address"
          value={selectedTokenA}
          onChange={e => setSelectedTokenA(e.target.value)}
        />
      </div>
      <div className="mb-2">
        <input
          className="border p-2 w-full"
          placeholder="Token B Address"
          value={selectedTokenB}
          onChange={e => setSelectedTokenB(e.target.value)}
        />
      </div>
      <div className="mb-2">
        <input
          className="border p-2 w-full"
          placeholder="Amount A"
          value={amountA}
          onChange={e => setAmountA(e.target.value)}
        />
      </div>
      <div className="mb-2">
        <input
          className="border p-2 w-full"
          placeholder="Amount B"
          value={amountB}
          onChange={e => setAmountB(e.target.value)}
        />
      </div>
      <button
        className="bg-green-600 text-white px-4 py-2 rounded w-full disabled:opacity-50"
        onClick={() => addLiquidity(selectedTokenA, selectedTokenB, amountA, amountB)}
        disabled={!canAdd}
      >
        Add Liquidity
      </button>
      {txStatus && <div className="mt-2 text-sm">{txStatus}</div>}
    </div>
  );
}
