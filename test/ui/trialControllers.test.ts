// The limited mainnet test in the two controllers: the wallet list and the swap limit are read again right before the
// wallet opens, so nothing that got past the form can reach a signature.
import { afterEach, describe, expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE = encodeSs58(new Uint8Array(32).fill(7), hash);
const BOB = encodeSs58(new Uint8Array(32).fill(8), hash);
type Trial = { wallets: readonly string[]; maxSwapUsdt: bigint };
const listed = (maxSwapUsdt = 10_000_000n): Trial => ({ wallets: [ALICE], maxSwapUsdt });

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });

function deps(trial: Trial) {
  const f = fakeSession({ held: 1_000_000_000n }), timers = manualTimers();
  const net = { ...TESTNET, trial } as typeof TESTNET & { trial: Trial };
  let n = 0;
  return { f, timers, net, d: {
    session: f.session, net, configOk: true, approvalsAllowed: true, statusAllows: () => true, statusAllowsAdd: () => true,
    activity: new ActivityStore(memoryStorage(), 'polkadex-testnet'), storage: memoryStorage(), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    now: () => 1_000, randomId: () => `${(++n).toString(16).padStart(8, '0')}cafe`, appCommit: 'abc123', hash,
  } };
}

async function swap(trial: Trial, text: string, o: { from?: 'USDT'; kind?: 'exactOut'; account?: string } = {}) {
  const s = deps(trial), ctl = new SwapController(s.d);
  stop = () => ctl.stop();
  ctl.start(); s.f.emitHead(10); await flush();
  ctl.setAccount({ address: o.account ?? ALICE, signer: {} }); await flush();
  if (o.from) ctl.flip();
  if (o.kind) ctl.setKind(o.kind);
  ctl.setText(text); s.timers.runAll(); await flush();
  return { ...s, ctl, issue: () => ctl.getSnapshot().preflight.issues[0]?.code ?? null };
}

async function deposit(trial: Trial, account = ALICE) {
  const s = deps(trial), ctl = new PoolController(s.d);
  stop = () => ctl.stop();
  ctl.start(); s.f.emitHead(10); await flush();
  ctl.setAccount({ address: account, signer: {} }); await flush();
  ctl.setAddText('USDT', '20'); await flush();
  return { ...s, ctl };
}

describe('swap', () => {
  test('a wallet that is not listed cannot open the review', async () => {
    const s = await swap(listed(), '10', { account: BOB });
    expect(s.issue()).toBe('trialWallet');
    s.ctl.openReview(); expect(s.ctl.getSnapshot().review).toBeNull();
    await s.ctl.confirm(); expect(s.f.sent).toHaveLength(0);
  });
  test('a listed wallet swaps up to the limit and not over it', async () => {
    const over = await swap(listed(), '100'); // about 17 USDT
    expect(over.issue()).toBe('trialCap'); over.ctl.openReview(); expect(over.ctl.getSnapshot().review).toBeNull(); over.ctl.stop();
    const s = await swap(listed(), '10');
    expect(s.issue()).toBeNull(); s.ctl.openReview(); await s.ctl.confirm(); expect(s.f.sent).toHaveLength(1);
  });
  test('a new block does not switch the button on for an amount over the limit', async () => {
    const s = await swap(listed(), '100'); expect(s.issue()).toBe('trialCap');
    s.f.emitHead(11);
    expect(s.issue()).toBe('trialCap'); expect(s.ctl.getSnapshot().reviewWait).toBeNull();
    await flush(); expect(s.issue()).toBe('trialCap');
    s.ctl.setText('10'); s.timers.runAll(); await flush(); expect(s.issue()).toBeNull();
  });
  test('the single-source cap holds between blocks in the same way', async () => {
    const s = deps(null as never), ctl = new SwapController({ ...s.d, net: { ...s.net, trial: null, limits: { ...s.net.limits, singleSourceSwapCapUsdt: 1_000_000n } } });
    stop = () => ctl.stop();
    ctl.start(); s.f.emitHead(10); await flush(); ctl.setAccount({ address: ALICE, signer: {} }); await flush();
    ctl.setText('10'); s.timers.runAll(); await flush();
    const issue = () => ctl.getSnapshot().preflight.issues[0]?.code;
    expect(issue()).toBe('singleSourceCap'); s.f.emitHead(11);
    expect(issue()).toBe('singleSourceCap'); expect(ctl.getSnapshot().reviewWait).toBeNull();
  });
  test('taken off the list while the review is open: nothing is sent', async () => {
    const s = await swap(listed(), '10'); s.ctl.openReview(); expect(s.ctl.getSnapshot().confirmEnabled).toBe(true);
    s.net.trial = { ...listed(), wallets: [] };
    await s.ctl.confirm(); expect(s.f.sent).toHaveLength(0);
  });
  test.each([
    ['PDEX in', '10', {}], ['USDT in', '2', { from: 'USDT' as const }], ['exact PDEX out', '5', { from: 'USDT' as const, kind: 'exactOut' as const }], ['exact USDT out', '2', { kind: 'exactOut' as const }],
  ])('the last guard before the wallet checks the list and the limit again (%s)', async (_name, text, o) => {
    const s = await swap(listed(), text, o); expect(s.issue()).toBeNull(); s.ctl.openReview(); await s.ctl.confirm();
    const { plan, h } = s.f.sent[0]!; const guard = h.beforeWallet!;
    if (!('path' in plan)) throw new Error('not a swap');
    const usdt = plan.path[0] === 'Native' ? plan.amountOut : plan.kind === 'exactIn' ? plan.amountIn : plan.amountInMax;
    expect(() => guard()).not.toThrow();
    if (text === '2') expect(usdt).toBe(2_000_000n);
    s.net.trial = listed(usdt); expect(() => guard()).not.toThrow();
    s.net.trial = listed(usdt - 1n); expect(() => guard()).toThrow();
  });
  test('the last guard refuses a wallet taken off the list', async () => {
    const s = await swap(listed(), '10'); s.ctl.openReview(); await s.ctl.confirm();
    s.net.trial = { ...listed(), wallets: [BOB] };
    expect(() => s.f.sent[0]!.h.beforeWallet!()).toThrow();
  });
});

describe('pool', () => {
  test('a deposit needs a listed wallet; the swap limit does not apply to it', async () => {
    const no = await deposit(listed(), BOB);
    expect(no.ctl.getSnapshot().add.issues[0]?.code).toBe('trialWallet');
    no.ctl.openReview(); expect(no.ctl.getSnapshot().review).toBeNull(); no.ctl.stop();
    const s = await deposit(listed(1n)); s.ctl.openReview(); await s.ctl.confirm(); expect(s.f.sent).toHaveLength(1);
    const guard = s.f.sent[0]!.h.beforeWallet!; expect(() => guard()).not.toThrow();
    s.net.trial = { ...listed(), wallets: [] }; expect(() => guard()).toThrow();
  });
  test('a withdrawal goes through for a wallet that is not listed', async () => {
    const s = await deposit(listed(), BOB);
    s.ctl.setTab('remove'); s.ctl.setPercent(50); await flush();
    expect(s.ctl.getSnapshot().remove.issues).toEqual([]);
    s.ctl.openReview(); await s.ctl.confirm(); expect(s.f.sent).toHaveLength(1);
    expect(() => s.f.sent[0]!.h.beforeWallet!()).not.toThrow();
  });
});
