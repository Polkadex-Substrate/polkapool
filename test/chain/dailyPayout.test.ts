import { expect, test, vi } from 'vitest';
import { call, word } from '../../src/bridge/abi.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { usdtRoute, TOKEN } from '../helpers/moveSetup.ts';

const capped = { ...SEPOLIA, hasDailyPayoutCap: true };
const encoded = (n: bigint) => '0x' + word(n);
function fixture(cap: unknown, used: unknown, block: unknown = '0x57', chain = '0xaa36a7') {
  const rpc = vi.fn(async (method: string, params: unknown[]) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_blockNumber') return block;
    if (method !== 'eth_call') throw new Error('unexpected method');
    return (params[0] as {data: string}).data === call('dailyCap()') ? cap : used;
  });
  return { rpc, evm: new EvmBridge(capped, rpc) };
}

test('read cap and usage on the pinned bridge at a single block, never the underlying asset', async () => {
  const big = 2n ** 180n;
  const { rpc, evm } = fixture(encoded(big + 17n), encoded(big));
  expect(await evm.dailyRemaining(usdtRoute)).toBe(17n);
  expect(rpc.mock.calls).toEqual([
    ['eth_chainId', []], ['eth_blockNumber', []],
    ['eth_call', [{ to: SEPOLIA.tokens.USDT, data: call('dailyCap()') }, '0x57']],
    ['eth_call', [{ to: SEPOLIA.tokens.USDT, data: call('usedToday()') }, '0x57']],
  ]);
});

test.each([0n, 9n, 10n])('zero or reduced cap with usage of 9 and cap %s', async cap => {
  const { evm } = fixture(encoded(cap), encoded(9n));
  expect(await evm.dailyRemaining(usdtRoute)).toBe(cap === 10n ? 1n : 0n);
});

test.each([
  ['empty cap', '0x', encoded(0n), '0x1'],
  ['short usage', encoded(4n), '0x00', '0x1'],
  ['extra word', encoded(4n), encoded(0n) + word(1n), '0x1'],
  ['malformed word', '0x' + 'z'.repeat(64), encoded(0n), '0x1'],
  ['missing usage', encoded(1n), null, '0x1'],
  ['missing head', encoded(4n), encoded(0n), null],
  ['moving tag', encoded(4n), encoded(0n), 'latest'],
  ['malformed block', encoded(4n), encoded(0n), '0x01'],
])('%s cannot authorize a move', async (_name, cap, used, block) => {
  const { evm } = fixture(cap, used, block);
  await expect(evm.dailyRemaining(usdtRoute)).rejects.toThrow();
});

test('a different chain or route contract never gets a cap query', async () => {
  const { evm, rpc } = fixture(encoded(5n), encoded(1n), '0x1', '0x1');
  await expect(evm.dailyRemaining(usdtRoute)).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
  const other = fixture(encoded(5n), encoded(1n));
  await expect(other.evm.dailyRemaining({ ...usdtRoute, contract: TOKEN })).rejects.toThrow();
  expect(other.rpc).not.toHaveBeenCalled();
});

test('a checksummed configuration matches the lower-case contract from the chain adapter', async () => {
  const { rpc } = fixture(encoded(43n), encoded(31n));
  const evm = new EvmBridge({ ...capped, tokens: { ...capped.tokens, USDT: `0x${usdtRoute.contract.slice(2).toUpperCase()}` } }, rpc);
  expect(await evm.dailyRemaining(usdtRoute)).toBe(12n);
});
