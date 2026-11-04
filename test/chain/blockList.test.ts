import { describe, expect, test, vi } from 'vitest';
import { EvmBridge, type Rpc } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { addressWord, call, word } from '../../src/bridge/abi.ts';

const TOKEN = `0x${'22'.repeat(20)}`, WHO = `0x${'33'.repeat(20)}`;
const listedCall = call('isBlackListed(address)', addressWord(WHO));
function setup(answer: (data: string) => Promise<string>) {
  const rpc = vi.fn<Rpc>(async (method, params) => {
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_call') return answer((params[0] as { data: string }).data);
    throw new Error(method);
  });
  return { rpc, evm: new EvmBridge(SEPOLIA, rpc) };
}

describe('issuer block list pre-flight (FR-B10, LLD 3.8)', () => {
  test('asks the token contract about the exact address at the latest state', async () => {
    const f = setup(async () => `0x${word(0n)}`);
    expect(await f.evm.blockList(TOKEN, WHO, true)).toBe('clear');
    expect(f.rpc).toHaveBeenCalledWith('eth_call', [{ to: TOKEN, data: listedCall }, 'latest']);
  });
  test('a listed address is reported as listed', async () => {
    expect(await setup(async () => `0x${word(1n)}`).evm.blockList(TOKEN, WHO, true)).toBe('listed');
  });
  test.each([
    ['a revert', async () => { throw new Error('execution reverted'); }],
    ['a short answer', async () => '0x'],
    ['a value that is not a boolean', async () => `0x${word(2n)}`],
  ])('%s is "not checked", never a pass', async (_name, answer) => {
    expect(await setup(answer).evm.blockList(TOKEN, WHO, true)).toBe('notChecked');
  });
  test('a token the configuration does not mark as supported is not asked at all', async () => {
    const f = setup(async () => `0x${word(0n)}`);
    expect(await f.evm.blockList(TOKEN, WHO, false)).toBe('notChecked');
    expect(f.rpc).not.toHaveBeenCalled();
  });
  test('an address that is not an Ethereum address is never reported clear', async () => {
    expect(await setup(async () => `0x${word(0n)}`).evm.blockList(TOKEN, 'bad', true)).toBe('notChecked');
  });
});
