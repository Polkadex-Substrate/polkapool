import { describe, expect, test, vi } from 'vitest';
import { EvmBridge, SubmissionNotStarted, publicRpc, type EvmTransaction, type Rpc } from '../../src/bridge/evm.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { addressWord, bytesCall, asciiHex, call, sendCall, SENT_TOPIC, word } from '../../src/bridge/abi.ts';
import type { Route } from '../../src/bridge/polkadex.ts';

const CONTRACT = `0x${'11'.repeat(20)}`, TOKEN = `0x${'22'.repeat(20)}`, SENDER = `0x${'33'.repeat(20)}`;
const TO = `0x${'44'.repeat(32)}`, HASH = `0x${'55'.repeat(32)}`, COMMITMENT = `0x${'66'.repeat(32)}`;
const route: Route = { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: 1n, collector: 'collector', spec: 394 };
// The fixture's own contracts, pinned in its config as each network pins the tokens its wallets hold. PDEX is its own bridge contract.
const PINNED = { bridgeContract: CONTRACT, symbol: 'TEST', decimals: 6 };
const CONFIG = { ...SEPOLIA, tokens: { PDEX: CONTRACT, USDT: CONTRACT }, walletTokens: { chainId: SEPOLIA.chainId, PDEX: { ...PINNED, address: CONTRACT }, USDT: { ...PINNED, address: TOKEN } } } as unknown as typeof SEPOLIA;
const W = (n: bigint) => `0x${word(n)}`;
function setup() {
  const values = new Map<string, string>([
    [call('host()'), `0x${addressWord(SEPOLIA.host)}`],
    [bytesCall('supportedChain(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(32n)}${word(8n)}${SEPOLIA.palletId.slice(2).padEnd(64, '0')}`],
    [call('paused()'), W(0n)], [call('frozen()'), W(0n)], [call('underlying()'), `0x${addressWord(TOKEN)}`], [call('decimals()'), W(6n)],
    [bytesCall('feeOf(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(1n)}${word(2n)}${word(1n)}`],
    [call('feeCollector()'), `0x${addressWord(SENDER)}`],
    // No perByteFee(bytes): Hyperbridge's hosts on Sepolia and Ethereum do not have it, so a read of it fails here as on chain (issue #193).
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
  const evm = new EvmBridge(CONFIG, rpc);
  return { evm, values, rpc, setReceipt(r: any, t: any) { receipt = r; tx = t; }, wrongChain() { chain = '0x1'; }, reorg() { canonical = 'other'; }, unfinalized() { finalized = '0x1'; } };
}
describe('EVM transfer safety', () => {
  test.each([
    ['another underlying token', { address: `0x${'77'.repeat(20)}` }], ['other decimals', { decimals: 18 }], ['another bridge contract', { bridgeContract: `0x${'78'.repeat(20)}` }],
  ])('a route is refused when the configured wallet token has %s', async (_name, patch) => {
    const f = setup(), walletTokens = { ...CONFIG.walletTokens, USDT: { ...CONFIG.walletTokens.USDT, ...patch } } as typeof SEPOLIA.walletTokens;
    expect(await f.evm.checkRoute(route)).toBe(TOKEN);
    await expect(new EvmBridge({ ...CONFIG, walletTokens }, f.rpc).checkRoute(route)).rejects.toThrow('move.routeMismatch');
  });
  test.each([
    { code: -32029, message: 'rate limit' },
    { code: -32602, message: 'invalid params', data: 'Block range too large' },
  ])('a reply for a different request cannot trigger a log retry or a smaller range ($code)', async error => {
    const rpc = publicRpc('https://rpc.example');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ id: 2, error }) })));
    try {
      const failure = await rpc('eth_getLogs', []).catch((e: Error) => e);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).toHaveProperty('message', 'move.rpc');
      expect(failure).not.toHaveProperty('cause');
    } finally { vi.unstubAllGlobals(); }
  });

  test('public RPC correlates replies and rejects HTTP errors, RPC errors and absent results', async () => {
    const fetch = vi.fn(), rpc = publicRpc('https://rpc.example'); vi.stubGlobal('fetch', fetch);
    try {
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 1, result: '0x1' }) });
      expect(await rpc('eth_chainId', [])).toBe('0x1');
      expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
      for (const response of [{ ok: false }, { ok: true, json: async () => ({ id: 0, result: 1 }) }, { ok: true, json: async () => ({ id: 4, error: {} }) }, { ok: true, json: async () => ({ id: 5 }) }]) {
        fetch.mockResolvedValueOnce(response); await expect(rpc('eth_call', [])).rejects.toThrow('move.rpc');
      }
      // The message stays move.rpc; the HTTP status or the JSON-RPC error rides along as the cause, so a caller can tell a rate limit or a range refusal (#335).
      fetch.mockResolvedValueOnce({ ok: false, status: 429 });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ message: 'move.rpc', cause: { status: 429 } });
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 7, error: { code: -32005, message: 'query returned more than 10000 results' } }) });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ message: 'move.rpc', cause: { code: -32005, message: 'query returned more than 10000 results' } });
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 8, error: 'odd' }) });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ message: 'move.rpc', cause: {} });
      // The public gateway says the range only in `data` (HTTP 200, -32602 invalid params): `data` rides along too,
      // a string as it is and anything else as JSON, at most 500 characters (#335 review).
      const tenderly = 'Block range too large: maximum 1400 blocks without an access key. Try [0xbc9519, 0xbc9a91], or use an access key for larger ranges.';
      fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 9, error: { code: -32602, message: 'invalid params', data: tenderly } }) });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ message: 'move.rpc', cause: { code: -32602, message: 'invalid params', data: tenderly } });
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 10, error: { code: -32000, message: 'x', data: { reason: 'too many blocks', max: 500 } } }) });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ cause: { data: '{"reason":"too many blocks","max":500}' } });
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 11, error: { code: -32000, message: 'x', data: 'y'.repeat(2000) } }) });
      await expect(rpc('eth_getLogs', [])).rejects.toMatchObject({ cause: { data: 'y'.repeat(500) } });
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 12, error: { code: -32000, message: 'x' } }) });
      expect(await rpc('eth_getLogs', []).catch((e: Error) => e.cause)).toEqual({ code: -32000, message: 'x' });
    } finally { vi.unstubAllGlobals(); }
    expect(new SubmissionNotStarted(null).message).toBe('move.unavailable');
  });
  test('public RPC tries an HTTP 429 again only when asked: after Retry-After seconds (at most 60), else 1, 2, 4 s, a bounded number of times (issue #188)', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const limited = (after?: string) => ({ ok: false, status: 429, headers: new Headers(after === undefined ? {} : { 'Retry-After': after }) });
    const waits: number[] = [], wait = async (ms: number) => { waits.push(ms); };
    try {
      // A caller that supplies no retry policy fails at once.
      fetch.mockResolvedValueOnce(limited('1'));
      await expect(publicRpc('https://rpc.example')('eth_call', [])).rejects.toThrow('move.rpc');
      expect(fetch).toHaveBeenCalledTimes(1);
      const rpc = publicRpc('https://rpc.example', { retries: 3, wait });
      fetch.mockReset().mockResolvedValueOnce(limited('7')).mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited('Thu, 10 Dec 2026 07:11:00 GMT'))
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 1, result: '0x1' }) });
      await expect(rpc('eth_getLogs', [])).resolves.toBe('0x1');
      expect(waits).toEqual([7000, 2000, 4000]);
      expect(fetch.mock.calls.map((c) => JSON.parse(c[1].body).id)).toEqual([1, 1, 1, 1]);
      waits.length = 0;
      fetch.mockReset().mockResolvedValue(limited());
      await expect(rpc('eth_getLogs', [])).rejects.toThrow('move.rpc');
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(waits).toEqual([1000, 2000, 4000]);
      waits.length = 0;
      fetch.mockReset().mockResolvedValueOnce(limited('3600')).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 3, result: '0x2' }) });
      await expect(rpc('eth_call', [])).resolves.toBe('0x2');
      expect(waits).toEqual([60_000]);
      // Every other failure is not tried again.
      waits.length = 0;
      fetch.mockReset().mockResolvedValueOnce({ ok: false, status: 503, headers: new Headers({ 'Retry-After': '1' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 5, error: { code: -32005, message: 'rate limit exceeded' } }) });
      await expect(rpc('eth_call', [])).rejects.toThrow('move.rpc');
      await expect(rpc('eth_call', [])).rejects.toThrow('move.rpc');
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(waits).toEqual([]);
    } finally { vi.unstubAllGlobals(); }
  });
  test.each(['eth_sendRawTransaction', 'eth_sendTransaction'])('a 429 on %s is never sent again, even with a retry: one POST, then move.rpc (review of #190, Medium)', async (method) => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '1' }), body: { cancel: vi.fn(async () => {}) } });
    vi.stubGlobal('fetch', fetch);
    const wait = vi.fn(async () => {});
    try {
      await expect(publicRpc('https://rpc.example', { retries: 4, wait })(method, ['0x00'])).rejects.toThrow('move.rpc');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  test('a 429 answer\'s body is cancelled before the wait, and the wait is told the method (review of #190, Low)', async () => {
    const order: string[] = [];
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, headers: new Headers(), body: { cancel: vi.fn(async () => { order.push('cancel'); }) } })
      .mockResolvedValueOnce({ ok: false, status: 429, headers: new Headers(), body: null })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 1, result: '0x1' }) });
    vi.stubGlobal('fetch', fetch);
    try {
      const rpc = publicRpc('https://rpc.example', { retries: 2, wait: async (ms: number, method: string) => { order.push(`wait ${ms} ${method}`); } });
      await expect(rpc('eth_getLogs', [])).resolves.toBe('0x1');
      expect(order).toEqual(['cancel', 'wait 1000 eth_getLogs', 'wait 2000 eth_getLogs']);
    } finally { vi.unstubAllGlobals(); }
  });
  test.each(['code', 'host', 'peer', 'paused', 'frozen'])('a %s route mismatch stops before quoting or sending', async (kind) => {
    const f = setup();
    if (kind === 'code') { const rpc = f.rpc.getMockImplementation()!; f.rpc.mockImplementation((m, p) => m === 'eth_getCode' ? Promise.resolve('0x') : rpc(m, p)); }
    if (kind === 'host') f.values.set(call('host()'), `0x${addressWord(TOKEN)}`);
    if (kind === 'peer') f.values.set(bytesCall('supportedChain(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(32n)}${word(1n)}${'ff'.padEnd(64, '0')}`);
    if (kind === 'paused' || kind === 'frozen') f.values.set(call(`${kind}()`), W(1n));
    await expect(f.evm.checkRoute(route)).rejects.toThrow(kind === 'paused' || kind === 'frozen' ? 'move.paused' : 'move.routeMismatch');
  });
  test.each([[0n, 1n, 100n], [1n, 0n, 100n], [1n, 3n, 100n]])('fee registration and precision units must be usable (%s, %s)', async (registered, unit, amount) => {
    const f = setup(); f.values.set(bytesCall('feeOf(bytes)', asciiHex(SEPOLIA.stateMachine)), `0x${word(registered)}${word(0n)}${word(unit)}`);
    await expect(f.evm.quote(route, SENDER, TO, amount)).rejects.toThrow('move.feeUnavailable');
  });
  test('native representations require no ERC20 approval, and a nonzero relayer fee requires a nonzero quote', async () => {
    const f = setup(); expect((await f.evm.quote({ ...route, asset: 'PDEX' }, SENDER, TO, 100n)).approval).toBeNull();
    const paid = new EvmBridge({ ...CONFIG, relayerFee: 1n }, f.rpc);
    const data = sendCall('quote', { dest: asciiHex(SEPOLIA.stateMachine), to: TO, amount: 100n, timeout: SEPOLIA.timeoutSeconds, relayerFee: 1n });
    f.values.set(data, W(0n)); await expect(paid.quote(route, SENDER, TO, 100n)).rejects.toThrow('nativeFeeUnavailable');
    f.values.set(data, W(10n)); expect((await paid.quote(route, SENDER, TO, 100n)).value).toBe(10n);
  });
  test('the host has no per-byte fee, so the quote asks it for none, and a zero relayer fee is free delivery without the contract quote (issue #193)', async () => {
    const f = setup();
    expect((await f.evm.quote(route, SENDER, TO, 100n)).value).toBe(0n);
    const calls = f.rpc.mock.calls.filter(([m]) => m === 'eth_call').map(([, p]) => p[0] as { to: string; data: string });
    expect(calls.filter((c) => c.to.toLowerCase() === SEPOLIA.host.toLowerCase()).map((c) => c.data)).toEqual([call('frozen()')]);
    expect(calls.map((c) => c.data)).not.toContain(sendCall('quote', { dest: asciiHex(SEPOLIA.stateMachine), to: TO, amount: 100n, timeout: SEPOLIA.timeoutSeconds, relayerFee: 0n }));
  });
  test('missing receipts, unavailable finality and incomplete canonical blocks remain pending', async () => {
    const f = setup(), expected = { from: SENDER, to: CONTRACT, data: '0xab', value: '0x0' };
    expect(await f.evm.receipt(HASH, expected)).toBeNull();
    f.setReceipt({ blockNumber: '0x10', blockHash: 'block', status: '0x1' }, null);
    const rpc = f.rpc.getMockImplementation()!;
    for (const missing of ['finalized', '0x10']) {
      f.rpc.mockImplementation((m, p) => m === 'eth_getBlockByNumber' && p[0] === missing ? Promise.resolve(null) : rpc(m, p));
      expect(await f.evm.receipt(HASH, expected)).toBeNull();
    }
    f.rpc.mockImplementation(rpc);
    for (const tx of [null, { ...expected, from: TOKEN, input: expected.data }, { ...expected, to: TOKEN, input: expected.data }, { ...expected, value: '0x1', input: expected.data }]) {
      f.setReceipt({ blockNumber: '0x10', blockHash: 'block', status: '0x1' }, tx); await expect(f.evm.receipt(HASH, expected)).rejects.toThrow('changed');
    }
  });
  test('a send event must be unique and complete; other contracts and topics cannot supply a commitment', async () => {
    const f = setup(), tx = { from: SENDER, to: CONTRACT, data: '0xab', value: '0x0' };
    for (const logs of [[], [{ address: TOKEN, topics: [SENT_TOPIC] }], [{ address: CONTRACT }], [{ address: CONTRACT, topics: [] }], [{ address: CONTRACT, topics: ['0x00'] }], [{ address: CONTRACT, topics: [SENT_TOPIC], data: '0x00' }]]) {
      f.setReceipt({ blockNumber: '0x10', blockHash: 'block', status: '0x1', logs }, { ...tx, input: tx.data });
      await expect(f.evm.sent(HASH, tx)).rejects.toThrow('unknown');
    }
    await expect(f.evm.delivered('bad')).rejects.toThrow('invalid');
    const request = vi.fn(async ({ method }: { method: string }) => method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_accounts' ? [SENDER] : '0x00');
    await expect(f.evm.send({ request }, tx)).rejects.toThrow('unknown');
    for (const accounts of [null, []]) {
      request.mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : accounts as any);
      await expect(f.evm.send({ request }, tx)).rejects.toThrow('accountChanged');
    }
  });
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
  test.each([
    ['no Ether', 'eth_getBalance', 'move.noFeeToken'], ['too few tokens', 'balance', 'move.balance'],
  ] as const)('a wallet with %s is told so before any gas estimate (#549)', async (_name, kind, error) => {
    const f = setup(), rpc = f.rpc.getMockImplementation()!;
    if (kind === 'balance') f.values.set(call('balanceOf(address)', addressWord(SENDER)), W(101n)); // 100 and a fee of 2
    else f.rpc.mockImplementation(async (method, params) => method === kind ? '0x0' : rpc(method, params));
    await expect(f.evm.quote(route, SENDER, TO, 100n)).rejects.toThrow(error);
    expect(f.rpc.mock.calls.some(([m]) => m === 'eth_estimateGas')).toBe(false);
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
    const f = setup(), paid = new EvmBridge({ ...CONFIG, relayerFee: 1n }, f.rpc);
    await expect(paid.quote(route, SENDER, TO, 1n)).rejects.toThrow();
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
