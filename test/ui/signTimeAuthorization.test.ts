// Issue #202 (security audit at 5adf218, finding 2): the library reads the signing information (nonce, header,
// runtime version) between the screen's last check and the call to the extension. A halt, the status answer timing
// out or an account change in that gap must stop the request before the extension is asked, and the history must
// say that nothing was sent. Each screen runs here through the real submit and the real status client; only the
// library and the extension are doubles.

import { afterEach, describe, expect, test, vi } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { submit, type AskedPayload, type ResultLike } from '../../src/chain/submit.ts';
import type { SendHandlers } from '../../src/chain/swapSession.ts';
import { EvmBridge, SubmissionNotStarted } from '../../src/bridge/evm.ts';
import { txLine } from '../../src/core/swap/txView.ts';
import { tKey } from '../../src/copy/en.ts';
import { StatusClient, STATUS_REFRESH_MS } from '../../src/chain/statusClient.ts';
import type { StatusFile } from '../../src/core/status/statusFile.ts';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { LP_SUPPLY, TX_HASH, fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import { ETH, moveSetup } from '../helpers/moveSetup.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash), BOB = encodeSs58(new Uint8Array(32).fill(8), hash);

// ---- the signed status file, read by the real client ----------------------------------------------------------
const NOW = 1_800_000_000, SIG = `0x${'ab'.repeat(64)}`;
const KEYS = [1, 2, 3].map((n) => `0x${String(n).repeat(64)}`) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`];
const file = (p: Record<string, unknown> = {}): StatusFile => ({
  body: JSON.stringify({ v: 1, network: TESTNET.id, seq: 5, issuedAt: NOW - 1, mode: 'normal', off: [], messageKey: null, ...p }),
  sigs: KEYS.slice(0, 2).map((key) => ({ key, sig: SIG })),
});
const clients: StatusClient[] = [];
afterEach(() => { for (const c of clients.splice(0)) c.stop(); });

async function signedStatus() {
  let now = NOW * 1000;
  const load = vi.fn(async () => file());
  const c = new StatusClient({
    net: { ...TESTNET, status: { ...TESTNET.status, publicKeys: KEYS, minSeq: 0 } }, storage: memoryStorage(), floorStore: sharedFloor().store,
    load, verifier: async () => (_m: Uint8Array, sig: string) => sig === SIG, now: () => now, ...manualTimers(),
  });
  clients.push(c); c.start(); await c.refresh();
  return {
    c,
    /** A newly signed halt, read while the library is busy. */
    async halt() { load.mockResolvedValue(file({ seq: 6, mode: 'halt' })); await c.refresh(); },
    /** The last answer is older than it may authorize for (DECISIONS 266), and no new read has come in. */
    expire() { now += STATUS_REFRESH_MS; },
  };
}

// ---- the library and the extension ----------------------------------------------------------------------------
const REGISTRY = { metadata: { extrinsic: { transactionExtensions: [] } } };

/** The library: it reads the signing information, which takes until `release`, and only then calls the signer. */
function library() {
  let release!: () => void;
  const lookup = new Promise<void>((r) => { release = r; });
  const tx = {
    async signAndSend(address: string, options: Record<string, unknown>, cb: (r: ResultLike) => void) {
      await lookup;
      const asked: AskedPayload = { version: 4, address, blockNumber: '0x0a', era: '', tip: '0x00', nonce: '0x05', assetId: null, method: '0x2e03' };
      await (options.signer as { signPayload(p: AskedPayload): Promise<unknown> }).signPayload(asked);
      queueMicrotask(() => cb({ status: { type: 'Ready' }, events: [], txHash: { toHex: () => TX_HASH } }));
      return () => {};
    },
  };
  return { tx, release };
}

/** As the chain session sends: the real submit, with the screen's handlers. */
function realSend(lib: ReturnType<typeof library>, account: { address: string; signer: unknown }, h: SendHandlers) {
  return submit(lib.tx, account, REGISTRY, { feeAsset: null, mortalityBlocks: 64 }, h.emit, {
    ...(h.beforeWallet ? { beforeWallet: h.beforeWallet } : {}),
    ...(h.onWalletRequest ? { onWalletRequest: h.onWalletRequest } : {}),
    currentHead: async () => 10,
    ...(h.onSentBlock ? { onSentBlock: h.onSentBlock } : {}),
    ...(h.onTxHash ? { onTxHash: h.onTxHash } : {}),
  });
}

const extensionFor = () => vi.fn(async () => ({ id: 1, signature: '0x00' }));
type Change = 'a halt' | 'a status timeout' | 'an account change';
const expected = {
  'a halt': 'This action is paused. Nothing was sent.',
  'a status timeout': 'The latest service status could not be confirmed. Nothing was sent.',
  'an account change': 'Your account changed. Nothing was sent.',
};

test('a recent verified halt and an expired status give different reasons for refusing approval', async () => {
  const st = await signedStatus();
  await st.halt();
  expect(st.c.allows('swap')).toBe(false);
  expect(st.c.hasRecentStatus()).toBe(true);
  st.expire();
  expect(st.c.allows('swap')).toBe(false);
  expect(st.c.hasRecentStatus()).toBe(false);
});

const CHANGES: Change[] = ['a halt', 'a status timeout', 'an account change'];

// ---- Swap ------------------------------------------------------------------------------------------------------
async function swapScreen() {
  const st = await signedStatus(), f = fakeSession(), timers = manualTimers(), storage = memoryStorage();
  const activity = new ActivityStore(storage, 'polkadex-testnet'), lib = library(), extension = extensionFor();
  let n = 0;
  const ctl = new SwapController({
    session: f.session, net: TESTNET, configOk: true, approvalsAllowed: true, statusAllows: () => st.c.allows('swap'), hasRecentStatus: () => st.c.hasRecentStatus(), activity, storage,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => 1_000, randomId: () => `${(++n).toString(16).padStart(8, '0')}cafe`, appCommit: 'abc123', hash,
  });
  vi.spyOn(f.session, 'send').mockImplementation((_plan, _hex, account, h) => realSend(lib, account, h));
  ctl.start(); f.emitHead(10); await flush();
  ctl.setAccount({ address: ALICE, signer: { signPayload: extension } }); await flush();
  ctl.setText('100'); timers.runAll(); await flush();
  ctl.openReview(); await ctl.confirm(); await flush();
  const change = async (what: Change) => {
    if (what === 'a halt') await st.halt();
    if (what === 'a status timeout') st.expire();
    if (what === 'an account change') ctl.setAccount({ address: BOB, signer: { signPayload: extension } });
  };
  return { ctl, lib, extension, activity, change };
}

describe('a swap', () => {
  test('a valid request: the extension is asked once and the swap is tracked by its reference', async () => {
    const s = await swapScreen(); expect(s.extension).not.toHaveBeenCalled();
    s.lib.release(); await flush();
    expect(s.extension).toHaveBeenCalledOnce();
    expect(s.activity.getSnapshot()[0]).toMatchObject({ state: 'broadcast', legs: [{ state: 'broadcast', txHash: TX_HASH }] });
    s.ctl.stop();
  });
  test.each(CHANGES)('a delayed signing-information lookup, followed by %s: the extension is never asked and the history says nothing was sent', async (what) => {
    const s = await swapScreen(); await s.change(what);
    s.lib.release(); await flush();
    expect(s.extension).not.toHaveBeenCalled();
    const record = s.activity.getSnapshot()[0]!;
    expect(record).toMatchObject({ state: 'rejected', legs: [{ state: 'rejected' }] });
    expect(record.legs[0]!.txHash).toBeUndefined();
    const tx = s.ctl.getSnapshot().tx!;
    expect(tKey(txLine(tx.state, tx.retracted).copyKey)).toBe(expected[what]);
    expect(tKey(record.legs[0]!.error!.copyKey)).toBe(expected[what]);
    s.ctl.stop();
  });
});

// ---- Pool ------------------------------------------------------------------------------------------------------
async function poolScreen(kind: 'add' | 'remove') {
  const st = await signedStatus(), f = fakeSession({ held: LP_SUPPLY / 100n }), timers = manualTimers(), storage = memoryStorage();
  const activity = new ActivityStore(storage, 'polkadex-testnet'), lib = library(), extension = extensionFor();
  let n = 0;
  const ctl = new PoolController({
    session: f.session, net: TESTNET, configOk: true, approvalsAllowed: true, statusAllowsAdd: () => st.c.allows('poolAdd'), hasRecentStatus: () => st.c.hasRecentStatus(), activity,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => 1_000, randomId: () => `${(++n).toString(16).padStart(8, '0')}cafe`, appCommit: 'abc123', hash,
  });
  vi.spyOn(f.session, 'send').mockImplementation((_plan, _hex, account, h) => realSend(lib, account, h));
  ctl.start(); f.emitHead(10); await flush();
  ctl.setAccount({ address: ALICE, signer: { signPayload: extension } }); await flush();
  if (kind === 'add') ctl.setAddText('USDT', '10');
  else { ctl.setTab('remove'); ctl.setPercent(25); }
  await flush();
  ctl.openReview(); await ctl.confirm(); await flush();
  const change = async (what: Change) => {
    if (what === 'a halt') await st.halt();
    if (what === 'a status timeout') st.expire();
    if (what === 'an account change') ctl.setAccount({ address: BOB, signer: { signPayload: extension } });
  };
  return { ctl, lib, extension, activity, change };
}

describe('a pool deposit', () => {
  test('a valid request: the extension is asked once and the deposit is tracked by its reference', async () => {
    const s = await poolScreen('add'); expect(s.extension).not.toHaveBeenCalled();
    s.lib.release(); await flush();
    expect(s.extension).toHaveBeenCalledOnce();
    expect(s.activity.getSnapshot()[0]).toMatchObject({ kind: 'poolAdd', state: 'broadcast', legs: [{ txHash: TX_HASH }] });
    s.ctl.stop();
  });
  test.each(CHANGES)('a delayed signing-information lookup, followed by %s: the extension is never asked and the history says nothing was sent', async (what) => {
    const s = await poolScreen('add'); await s.change(what);
    s.lib.release(); await flush();
    expect(s.extension).not.toHaveBeenCalled();
    const record = s.activity.getSnapshot()[0]!;
    expect(record).toMatchObject({ kind: 'poolAdd', state: 'rejected', legs: [{ state: 'rejected' }] });
    expect(record.legs[0]!.txHash).toBeUndefined();
    const tx = s.ctl.getSnapshot().tx!;
    expect(tKey(txLine(tx.state, tx.retracted).copyKey)).toBe(expected[what]);
    expect(tKey(record.legs[0]!.error!.copyKey)).toBe(expected[what]);
    s.ctl.stop();
  });
});

describe('a pool withdrawal keeps its own policy: a halt never stops it (PRD Appendix A)', () => {
  test.each(['a halt', 'a status timeout'] as const)('a delayed signing-information lookup, followed by %s: the extension is still asked', async (what) => {
    const s = await poolScreen('remove'); await s.change(what);
    s.lib.release(); await flush();
    expect(s.extension).toHaveBeenCalledOnce();
    expect(s.activity.getSnapshot()[0]).toMatchObject({ kind: 'poolRemove', state: 'broadcast', legs: [{ txHash: TX_HASH }] });
    s.ctl.stop();
  });
  test('a delayed signing-information lookup, followed by an account change: the extension is never asked', async () => {
    const s = await poolScreen('remove'); await s.change('an account change');
    s.lib.release(); await flush();
    expect(s.extension).not.toHaveBeenCalled();
    expect(s.activity.getSnapshot()[0]).toMatchObject({ kind: 'poolRemove', state: 'rejected' });
    s.ctl.stop();
  });
});

// ---- Bridge, Polkadex to Ethereum ------------------------------------------------------------------------------
async function moveOut() {
  const st = await signedStatus(), m = moveSetup(), lib = library(), extension = extensionFor();
  m.deps.hasRecentStatus = () => st.c.hasRecentStatus();
  m.deps.allowed = (direction) => st.c.allows(direction === 'in' ? 'moveIn' : 'moveOut');
  vi.mocked(m.chain.send).mockImplementation((_p, _hex, account, h) => realSend(lib, account, h));
  m.c.setAccount({ address: ALICE, signer: { signPayload: extension } });
  m.c.setForm({ direction: 'out' }); await m.c.review(); m.c.confirmRecipient(true); await m.c.confirm(); await flush();
  const change = async (what: Change) => {
    if (what === 'a halt') await st.halt();
    if (what === 'a status timeout') st.expire();
    if (what === 'an account change') m.c.setAccount({ address: BOB, signer: { signPayload: extension } });
  };
  return { c: m.c, chain: m.chain, lib, extension, change };
}

describe('a move from Polkadex', () => {
  test('a valid request: the extension is asked once and the move is tracked by its reference', async () => {
    const s = await moveOut(); expect(s.chain.send).toHaveBeenCalledOnce(); expect(s.extension).not.toHaveBeenCalled();
    s.lib.release(); await flush();
    expect(s.extension).toHaveBeenCalledOnce();
    expect(s.c.getSnapshot().record).toMatchObject({ state: 'source', hash: TX_HASH });
    expect(s.c.pending()).toBe(true);
    s.c.stop();
  });
  test.each(CHANGES)('a delayed signing-information lookup, followed by %s: the extension is never asked and the move ends as never requested', async (what) => {
    const s = await moveOut(); await s.change(what);
    s.lib.release(); await flush();
    expect(s.extension).not.toHaveBeenCalled();
    const record = s.c.getSnapshot().record!;
    // Never requested: failed with no reference and without the "the wallet was asked, nothing was sent" ending.
    expect(record).toMatchObject({ state: 'failed', hash: null });
    expect(record.ended).toBeUndefined();
    expect(s.c.getSnapshot().history[0]).toEqual(record);
    expect(s.c.pending()).toBe(false);
    expect(tKey(s.c.getSnapshot().error!)).toBe(expected[what]);
    s.c.stop();
  });
});


test.each(CHANGES)('an incoming Move refuses before the wallet after %s during simulation', async what => {
  const st = await signedStatus(), m = moveSetup();
  m.deps.allowed = () => st.c.allows('moveIn');
  m.deps.hasRecentStatus = () => st.c.hasRecentStatus();
  await m.c.connect(m.provider);
  await m.c.review();
  m.c.confirmRecipient(true);
  const prompt = vi.fn();
  vi.mocked(m.evm.send).mockImplementationOnce(async (_provider, _tx, check) => {
    check!();
    if (what === 'a halt') await st.halt();
    if (what === 'a status timeout') st.expire();
    if (what === 'an account change') m.c.setAccount({ address: BOB, signer: {} });
    try { check!(); } catch (error) { throw new SubmissionNotStarted(error); }
    prompt();
    return TX_HASH;
  });
  await m.c.confirm();
  expect(m.evm.send).toHaveBeenCalledOnce();
  expect(prompt).not.toHaveBeenCalled();
  expect(m.c.getSnapshot().record).toMatchObject({ state: 'failed', hash: null });
  expect(tKey(m.c.getSnapshot().error!)).toBe(expected[what]);
  m.c.stop();
});

test('a genuine rejection in the wallet still says approval was cancelled', async () => {
  const s = await swapScreen();
  s.extension.mockRejectedValueOnce(new Error('Cancelled by user'));
  s.lib.release(); await flush();
  expect(s.extension).toHaveBeenCalledOnce();
  const tx = s.ctl.getSnapshot().tx!;
  expect(tKey(txLine(tx.state, tx.retracted).copyKey)).toBe('The approval was cancelled. Nothing was sent.');
  s.ctl.stop();
});

const invalidated = 'The review is no longer valid. Nothing was sent. Review the details again.';

for (const kind of ['swap', 'deposit'] as const) {
  test.each(['stop', 'extension'] as const)(`${kind} with the same address after a %s change cannot prompt the original wallet`, async change => {
    const s = kind === 'swap' ? await swapScreen() : await poolScreen('add');
    if (change === 'stop') s.ctl.stop();
    else s.ctl.setAccount({ address: ALICE, source: 'other', signer: { signPayload: vi.fn() } });
    s.lib.release(); await flush();
    expect(s.extension).not.toHaveBeenCalled();
    const record = s.activity.getSnapshot()[0]!;
    expect(record.state).toBe('rejected');
    expect(tKey(record.legs[0]!.error!.copyKey)).toBe(change === 'stop' ? invalidated : expected['an account change']);
    s.ctl.stop();
  });
}

test('a runtime upgrade invalidates the Move review without blaming the account', async () => {
  const m = moveSetup();
  m.c.setForm({ direction: 'out' }); await m.c.review(); m.c.confirmRecipient(true);
  const before = m.c.getSnapshot().account;
  vi.mocked(m.chain.send).mockImplementationOnce((_p, _hex, _a, h) => {
    m.f.upgrade(395); h.beforeWallet!(); throw new Error('expected a refusal');
  });
  await m.c.confirm();
  expect(m.c.getSnapshot().account).toBe(before);
  expect(m.c.getSnapshot().record).toMatchObject({ state: 'failed', hash: null });
  expect(tKey(m.c.getSnapshot().error!)).toBe(invalidated);
  m.c.stop();
});

test.each(['account', 'network'] as const)('a sending wallet %s change during the real Move simulation prevents the request', async change => {
  const m = moveSetup();
  await m.c.connect(m.provider); await m.c.review(); m.c.confirmRecipient(true);
  let simulated = false;
  const evm = new EvmBridge(m.net.bridge!, async method => {
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_estimateGas') { simulated = true; return '0xf4240'; }
    throw new Error('Unexpected RPC ' + method);
  });
  vi.mocked(m.evm.send).mockImplementationOnce(evm.send.bind(evm));
  m.provider.request.mockImplementation(async ({ method }) => {
    if (method === 'eth_chainId') return simulated && change === 'network' ? '0x1' : '0xaa36a7';
    if (method === 'eth_accounts') return [simulated && change === 'account' ? '0x' + '22'.repeat(20) : ETH];
    throw new Error('Unexpected wallet request');
  });
  await m.c.confirm();
  expect(simulated).toBe(true);
  expect(m.provider.request.mock.calls.map(([p]) => p.method)).not.toContain('eth_sendTransaction');
  expect(m.c.getSnapshot().record).toMatchObject({ state: 'failed', hash: null });
  const message = tKey(m.c.getSnapshot().error!, { chain: 'Sepolia' });
  expect(message).toBe(change === 'account' ? expected['an account change'] : 'Switch your Ethereum wallet to Sepolia and connect again. Nothing was sent.');
  m.c.stop();
});
