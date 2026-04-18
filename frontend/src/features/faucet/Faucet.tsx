import { useState } from 'react';
import { useFaucet } from './useFaucet';
import faucetAbi from '../../contracts/abis/faucet/Faucet.sol/Faucet.json';

type FaucetProps = {
  faucetAddress: string;
  tokenA?: string;
  tokenB?: string;
};

export default function Faucet({ faucetAddress, tokenA = '', tokenB = '' }: FaucetProps) {
  const [token, setToken] = useState('');
  const { request, requestBoth, txStatus } = useFaucet(
    faucetAddress,
    faucetAbi
  );

  return (
    <div className="p-6 bg-white rounded shadow w-full max-w-md">
      <h2 className="text-2xl font-bold mb-4">Faucet</h2>
      <div className="mb-2">
        <input
          className="border p-2 w-full"
          placeholder="Token Address (or leave blank for both)"
          value={token}
          onChange={e => setToken(e.target.value)}
        />
      </div>
      {token ? (
        <button
          className="bg-blue-600 text-white px-4 py-2 rounded w-full"
          onClick={() => request(token)}
        >
          Request Token
        </button>
      ) : (
        <button
          className="bg-green-600 text-white px-4 py-2 rounded w-full"
          onClick={() => requestBoth()}
        >
          Request Both Tokens
        </button>
      )}
      {txStatus && <div className="mt-2 text-sm">{txStatus}</div>}
    </div>
  );
}
