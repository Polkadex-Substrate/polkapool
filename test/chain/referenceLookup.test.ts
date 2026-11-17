// A typed sending reference is looked up before it is saved (audit UI-2): on
// Ethereum the transaction it names must be the saved one field by field; on
// Polkadex a block of the sending window must hold it with the saved call and
// signer.
import { describe, expect, test, vi } from 'vitest';
import { EvmBridge, type EvmTransaction, type Rpc } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { createBridgeChain } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';

const HASH = `0x${'55'.repeat(32)}`, FROM = `0x${'aa'.repeat(20)}`, TO = `0x${'bb'.repeat(20)}`;
const expected: EvmTransaction = { from: FROM, to: TO, data: '0xaabb', value: '0x0' };

describe('an Ethereum reference is the saved transaction or it is not kept', () => {
  function evm(tx: unknown, chain = '0xaa36a7') {
    const rpc = vi.fn<Rpc>(async (method) => method === 'eth_chainId' ? chain : method === 'eth_getTransactionByHash' ? tx : null);
    return { bridge: new EvmBridge(SEPOLIA, rpc), rpc };
  }
  test('a transaction the node does not know is missing', async () => {
    const { bridge, rpc } = evm(null);
    expect(await bridge.match(HASH, expected)).toBe('missing');
    expect(rpc).toHaveBeenCalledWith('eth_getTransactionByHash', [HASH]);
  });
  test('the same sender, contract, data and value in any letter case and value spelling is found', async () => {
    const tx = { hash: HASH, from: FROM.toUpperCase().replace('0X', '0x'), to: TO, input: '0xAABB', value: '0x00' };
    expect(await evm(tx).bridge.match(HASH, expected)).toBe('found');
  });
  test.each([
    ['another sender', { from: TO }], ['another contract', { to: FROM }], ['a contract creation', { to: null }],
    ['other data', { input: '0xaabc' }], ['another value', { value: '0x1' }], ['no value', { value: undefined }], ['an unreadable value', { value: 'x' }],
  ])('%s is another transaction', async (_name, patch) => {
    expect(await evm({ from: FROM, to: TO, input: '0xaabb', value: '0x0', ...patch }).bridge.match(HASH, expected)).toBe('other');
  });
  test('the wrong Ethereum network is refused before the lookup', async () => {
    const { bridge, rpc } = evm(null, '0x1');
    await expect(bridge.match(HASH, expected)).rejects.toThrow('move.wrongNetwork');
    expect(rpc).not.toHaveBeenCalledWith('eth_getTransactionByHash', [HASH]);
  });
});

describe('a Polkadex reference is looked up in the sending window', () => {
  const codec = (v: unknown) => ({ toString: () => String(v), toHex: () => String(v) });
  function chain(best: number, blocks: Record<number, Array<{ hash: string; signer?: string; call?: string }> | null>) {
    const asked: number[] = [];
    const api: any = {
      runtimeVersion: { specVersion: codec(394) }, registry: { chainDecimals: [12] },
      rpc: { chain: {
        getHeader: async () => ({ number: codec(best) }),
        getBlockHash: async (n: number) => { asked.push(n); return codec(blocks[n] === null ? '0x0000' : `0xblock${n}`); },
        getBlock: async (h: string) => ({ block: { extrinsics: (blocks[Number(String(h).slice(7))] ?? []).map((x) => ({ hash: codec(x.hash), signer: x.signer, method: codec(x.call) })) } }),
      } },
    };
    const client = { api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient;
    return { bridge: createBridgeChain(client), asked };
  }
  test('found with the saved call and signer in a best block of the window, pruned blocks skipped', async () => {
    const c = chain(20, { 10: null, 12: [{ hash: '0xother' }, { hash: HASH.toUpperCase().replace('0X', '0x'), signer: 'owner', call: '0x4800' }] });
    expect(await c.bridge.locate!(HASH, 10, '0x4800', 'owner')).toBe(true);
    expect(c.asked).toEqual([10, 11, 12]);
  });
  test('not in any block up to the best head or the end of the window is not found', async () => {
    const short = chain(15, {});
    expect(await short.bridge.locate!(HASH, 10, '0x4800', 'owner')).toBe(false);
    expect(short.asked).toEqual([10, 11, 12, 13, 14, 15]);
    const long = chain(10_000, {});
    expect(await long.bridge.locate!(HASH, 10, '0x4800', 'owner')).toBe(false);
    expect(long.asked.at(-1)).toBe(10 + TESTNET.limits.mortalityBlocks + 1);
  });
  test.each([['another call', 'owner', '0x4801'], ['another signer', 'other', '0x4800']])('%s under this reference is another transaction', async (_name, signer, call) => {
    const c = chain(20, { 11: [{ hash: HASH, signer, call }] });
    await expect(c.bridge.locate!(HASH, 10, '0x4800', 'owner')).rejects.toThrow('move.changed');
  });
});
