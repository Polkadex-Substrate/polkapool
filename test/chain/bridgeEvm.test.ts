import { describe, expect, test, vi } from 'vitest';
import { EvmBridge, SubmissionNotStarted, type EvmTransaction, type Rpc } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { addressWord, bytesCall, asciiHex, call, SENT_TOPIC, word } from '../../src/bridge/abi.ts';
import type { Route } from '../../src/bridge/polkadex.ts';

const CONTRACT = `0x${'11'.repeat(20)}`, TOKEN = `0x${'22'.repeat(20)}`, SENDER = `0x${'33'.repeat(20)}`;
const TO = `0x${'44'.repeat(32)}`, HASH = `0x${'55'.repeat(32)}`, COMMITMENT = `0x${'66'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 1n, collector: 'collector', spec: 394 };
const W = (n: bigint) => `0x${word(n)}`;
function setup() {
  const values = new Map<string, string>([
    [call('host()'), `0x${addressWord(SEPOLIA.host)}`],
    [bytesCall('supportedChain(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(32n)}${word(8n)}${SEPOLIA.palletId.slice(2).padEnd(64, '0')}`],
    [call('paused()'), W(0n)], [call('frozen()'), W(0n)], [call('underlying()'), `0x${addressWord(TOKEN)}`], [call('decimals()'), W(6n)],
    [bytesCall('feeOf(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(1n)}${word(2n)}${word(1n)}`],
    [call('feeCollector()'), `0x${addressWord(SENDER)}`],
    [bytesCall('perByteFee(bytes)', asciiHex(SEPOLIA.stateMachine)), W(0n)],
    [call('balanceOf(address)', addressWord(SENDER)), W(100000n)],
    [call('allowance(address,address)', addressWord(SENDER), addressWord(CONTRACT)), W(0n)],
  ]);
  let receipt: any = null;
  let tx: any = null;
  let chain = '0xaa36a7', finalized = '0x20', canonical = 'block';
  const rpc = vi.fn<Rpc>(async (method, params) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_getCode') return '0xab';
    if (method === 'eth_getBalance') return '0xffffffffff';
    if (method === 'eth_gasPrice') return '0x2';
    if (method === 'eth_estimateGas') return '0x5208';
    if (method === 'eth_call') {
      const data = (params[0] as { data: string }).data;
      if (!values.has(data)) throw new Error('unconfigured call');
      return values.get(data);
    }
    if (method === 'eth_getTransactionReceipt') return receipt;
    if (method === 'eth_getTransactionByHash') return tx;
    if (method === 'eth_getBlockByNumber') return { number: finalized, hash: canonical };
    throw new Error(method);
  });
  const evm = new EvmBridge(SEPOLIA, rpc);
  return { evm, values, rpc, setReceipt(r: any, t: any) { receipt = r; tx = t; }, wrongChain() { chain = '0x1'; }, reorg() { canonical = 'other'; }, unfinalized() { finalized = '0x1'; } };
}
describe('EVM transfer safety', () => {
  test('exact approval includes token fee; nonzero allowance is reset first; approval is separate from sending', async () => {
    const f = setup();
    const q = await f.evm.quote(route, SENDER, TO, 100n);
    expect(q.tokenFee).toBe(2n); expect(q.value).toBe(0n);
    expect(q.approval?.data).toBe(call('approve(address,uint256)', addressWord(CONTRACT), word(102n)));
    expect(q.approval?.to).toBe(TOKEN); expect(q.gasFee).toBe(0n); expect(q.approvalGasFee).toBe(42000n);
    f.values.set(call('allowance(address,address)', addressWord(SENDER), addressWord(CONTRACT)), W(1n));
    expect((await f.evm.quote(route, SENDER, TO, 100n)).approval?.data).toBe(call('approve(address,uint256)', addressWord(CONTRACT), word(0n)));
    f.values.set(call('allowance(address,address)', addressWord(SENDER), addressWord(CONTRACT)), W(102n));
    expect((await f.evm.quote(route, SENDER, TO, 100n)).approval).toBeNull();
    expect(f.rpc.mock.calls.filter(([m]) => m === 'eth_estimateGas')).toHaveLength(3);
  });
  test('missing registration, wrong decimals and unreadable fee each refuse', async () => {
    const f = setup();
    f.values.set(call('decimals()'), W(12n));
    await expect(f.evm.quote(route, SENDER, TO, 1n)).rejects.toThrow('routeMismatch');
    f.values.set(call('decimals()'), W(6n));
    f.values.delete(bytesCall('feeOf(bytes)', asciiHex(SEPOLIA.stateMachine)));
    await expect(f.evm.quote(route, SENDER, TO, 1n)).rejects.toThrow();
    f.wrongChain(); await expect(f.evm.checkRoute(route)).rejects.toThrow('wrongNetwork');
  });
  test('a nonzero delivery fee quote error is never changed to zero', async () => {
    const f = setup(); f.values.set(bytesCall('perByteFee(bytes)', asciiHex(SEPOLIA.stateMachine)), W(1n));
    await expect(f.evm.quote(route, SENDER, TO, 1n)).rejects.toThrow();
  });
  test('checks selected wallet account and chain again before sending reviewed bytes', async () => {
    const f = setup(), tx: EvmTransaction = { from: SENDER, to: CONTRACT, data: '0xab', value: '0x1' };
    const request = vi.fn(async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_accounts' ? [SENDER] : HASH);
    expect(await f.evm.send({ request }, tx)).toBe(HASH);
    expect(request).toHaveBeenLastCalledWith({ method: 'eth_sendTransaction', params: [{ ...tx, chainId: '0xaa36a7' }] });
    request.mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0x1' : [SENDER]);
    await expect(f.evm.send({ request }, tx)).rejects.toThrow('wrongNetwork');
    request.mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [TOKEN]);
    await expect(f.evm.send({ request }, tx)).rejects.toThrow('accountChanged');
  });
  test('source inclusion alone, a reorg or a reverted receipt never means delivery', async () => {
    const f = setup(), expected = { from: SENDER, to: CONTRACT, data: '0xab', value: '0x0' };
    const receipt = { blockNumber: '0x10', blockHash: 'block', status: '0x1', logs: [{ address: CONTRACT, topics: [SENT_TOPIC], data: `0x${word(0n).repeat(4)}${COMMITMENT.slice(2)}` }] };
    f.setReceipt(receipt, { ...expected, input: expected.data });
    expect(await f.evm.sent(HASH, expected)).toBe(COMMITMENT);
    f.setReceipt({ ...receipt, status: '0x0' }, { ...expected, input: expected.data });
    await expect(f.evm.sent(HASH, expected)).rejects.toThrow('failed');
    f.setReceipt(receipt, { ...expected, input: '0xac' });
    await expect(f.evm.sent(HASH, expected)).rejects.toThrow('changed');
    f.reorg(); expect(await f.evm.sent(HASH, expected)).toBeNull();
    f.unfinalized(); expect(await f.evm.sent(HASH, expected)).toBeNull();
  });
  test.each(['cancel', 'account', 'network'])('a %s change during final simulation never opens a signing request', async (change) => {
    const f = setup(), tx = { from: SENDER, to: CONTRACT, data: '0xab', value: '0x0' };
    let account = SENDER, chain = '0xaa36a7', cancelled = false;
    const rpc = f.rpc.getMockImplementation()!;
    f.rpc.mockImplementation(async (method, params) => {
      if (method === 'eth_estimateGas') {
        if (change === 'cancel') cancelled = true;
        if (change === 'account') account = TOKEN;
        if (change === 'network') chain = '0x1';
      }
      return rpc(method, params);
    });
    const request = vi.fn(async ({ method }: { method: string }) => method === 'eth_chainId' ? chain : method === 'eth_accounts' ? [account] : HASH);
    await expect(f.evm.send({ request }, tx, () => { if (cancelled) throw new Error('move.cancelled'); })).rejects.toBeInstanceOf(SubmissionNotStarted);
    expect(request.mock.calls.some(([r]) => r.method === 'eth_sendTransaction')).toBe(false);
  });
  test('a lost wallet response after eth_sendTransaction is never labelled as not submitted', async () => {
    const f = setup(), lost = new Error('connection lost');
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return '0xaa36a7';
      if (method === 'eth_accounts') return [SENDER];
      throw lost;
    });
    await expect(f.evm.send({ request }, { from: SENDER, to: CONTRACT, data: '0xab', value: '0x0' })).rejects.toBe(lost);
    expect(request.mock.calls.filter(([r]) => r.method === 'eth_sendTransaction')).toHaveLength(1);
  });
  test('delivery uses the exact commitment at the finalized destination state', async () => {
    const f = setup(), data = call('requestReceipts(bytes32)', COMMITMENT.slice(2));
    f.values.set(data, W(0n)); expect(await f.evm.delivered(COMMITMENT)).toBe(false);
    f.values.set(data, `0x${addressWord(SENDER)}`); expect(await f.evm.delivered(COMMITMENT)).toBe(true);
    expect(f.rpc).toHaveBeenLastCalledWith('eth_call', [{ to: SEPOLIA.host, data }, 'finalized']);
  });
});
