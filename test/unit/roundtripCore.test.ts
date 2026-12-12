// The pure parts of the scripted bridge round trip (scripts/spikes/lib/roundtrip.ts):
// arguments, refusal rules, fee placement (S7-4), timings (S7-9), the evidence
// file and its summary, and the bytes of a legacy EIP-155 transaction (checked
// against the EIP's own example). The live run is the CEO's (docs/TESTING-BRIDGE.md,
// Scripted round trip).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keccak_256 } from '@noble/hashes/sha3';
import { describe, expect, test } from 'vitest';
import * as core from '../../scripts/spikes/lib/roundtrip.ts';
import type { Balances, LegInput } from '../../scripts/spikes/lib/roundtrip.ts';

const D = { rpc: 'wss://node.example', sepoliaRpc: 'https://sepolia.example' };
const USDT = { symbol: 'tUSDT', decimals: 6 };
const SUSDT = { symbol: 'tUSDT on Sepolia', decimals: 6 };
const PDEX = { symbol: 'PDEX', decimals: 12 };
const ETH = { symbol: 'ETH', decimals: 18 };
const U = 1_000_000n;

test('the module is import-free', () => {
  const src = readFileSync(new URL('../../scripts/spikes/lib/roundtrip.ts', import.meta.url), 'utf8');
  expect(src).not.toMatch(/^\s*import\s/m);
  expect(src).not.toMatch(/\b(process|fetch|WebSocket|require|Date\.now|Math\.random|console)\b/);
});

describe('parseArgs', () => {
  test('defaults: both directions, 2 tUSDT out, 1 tUSDT in, one run, dry run, the configured endpoints', () => {
    expect(core.parseArgs([], D)).toEqual({ directions: ['out', 'in'], send: false, checksOnly: false, runs: 1, amount: { out: '2', in: '1' }, rpc: D.rpc,
      sepoliaRpc: D.sepoliaRpc, watchMinutes: 90, polkadexAddress: null, sepoliaAddress: null, relayerHours: 72, relayerMaxAgeHours: 24, help: false, errors: [] });
  });
  test('every option', () => {
    const o = core.parseArgs(['--direction', 'in', '--amount', '3', '--amount-out', '4.5', '--runs', '10', '--watch-minutes', '30',
      '--rpc', 'ws://local', '--sepolia-rpc', 'https://free.example/rpc', '--send', '-h'], D);
    expect(o).toEqual({ directions: ['in'], send: true, checksOnly: false, runs: 10, amount: { out: '4.5', in: '3' }, rpc: 'ws://local',
      sepoliaRpc: 'https://free.example/rpc', watchMinutes: 30, polkadexAddress: null, sepoliaAddress: null, relayerHours: 72, relayerMaxAgeHours: 24, help: true, errors: [] });
    expect(core.parseArgs(['--direction', 'out', '--amount-in', '.5', '--help'], D)).toMatchObject({ directions: ['out'], amount: { out: '2', in: '.5' }, help: true });
    expect(core.parseArgs(['--direction', 'both'], D).directions).toEqual(['out', 'in']);
  });
  test('refuses what it cannot use, and never takes a secret as an argument', () => {
    const bad = (argv: string[]) => core.parseArgs(argv, D).errors;
    expect(bad(['--direction', 'up'])).toEqual(['--direction must be out, in or both']);
    expect(bad(['--amount', '1,5'])).toEqual(['--amount must be a plain decimal number of tUSDT, such as 2 or 0.5']);
    expect(bad(['--runs', '0'])).toEqual(['--runs must be a whole number from 1 to 20']);
    expect(bad(['--runs', '21'])).toHaveLength(1);
    expect(bad(['--runs', '2.5'])).toHaveLength(1);
    expect(bad(['--watch-minutes', '1441'])).toEqual(['--watch-minutes must be a whole number from 1 to 1440']);
    expect(bad(['--rpc', 'https://x'])).toEqual(['--rpc must be a ws:// or wss:// address']);
    expect(bad(['--sepolia-rpc', 'http://x'])).toEqual(['--sepolia-rpc must be an https:// address']);
    expect(bad(['--secret'])).toEqual(['unknown option --secret']);
    expect(bad(['word word'])).toEqual(['unexpected argument at position 1 (not shown); the secrets are never arguments, they are asked for']);
    // A secret pasted as an argument never reaches the screen: only its position, and an option's name, are said.
    const pasted = core.parseArgs(['--runs', '2', 'abandon ability able about', `0x${'5a'.repeat(32)}`, `--key=0x${'6b'.repeat(32)}`], D).errors;
    expect(pasted).toEqual(['unexpected argument at position 3 (not shown); the secrets are never arguments, they are asked for',
      'unexpected argument at position 4 (not shown); the secrets are never arguments, they are asked for', 'unknown option --key']);
    expect(pasted.join('\n')).not.toMatch(/abandon|5a5a|6b6b/);
    expect(bad(['--runs'])).toEqual(['--runs needs a value']);
    const o = core.parseArgs(['--direction', '--send'], D);
    expect(o.errors).toEqual(['--direction needs a value']);
    expect(o.send).toBe(true);
    for (const flag of ['--amount', '--watch-minutes', '--rpc', '--sepolia-rpc', '--relayer-hours', '--polkadex-address', '--sepolia-address']) expect(bad([flag])).toEqual([`${flag} needs a value`]);
    expect(core.USAGE).toMatch(/--send/);
  });
});

describe('amounts', () => {
  test('decimalText and show keep every digit', () => {
    expect(core.decimalText(2_500_000n, 6)).toBe('2.5');
    expect(core.decimalText(0n, 6)).toBe('0');
    expect(core.decimalText(-1n, 6)).toBe('-0.000001');
    expect(core.decimalText(7n, 0)).toBe('7');
    expect(core.show(3n * U, USDT)).toBe('3 tUSDT');
  });
  test('toUnits is exact or null', () => {
    expect(core.toUnits(2n, 6, 18)).toBe(2_000_000_000_000n);
    expect(core.toUnits(2_000_000_000_000n, 18, 6)).toBe(2n);
    expect(core.toUnits(2_000_000_000_001n, 18, 6)).toBeNull();
    expect(core.toUnits(5n, 6, 6)).toBe(5n);
  });
  test('withHeadroom rounds up', () => {
    expect(core.withHeadroom(16_800n, 25)).toBe(21_000n);
    expect(core.withHeadroom(1n, 25)).toBe(2n);
  });
});

describe('the Sepolia key as typed', () => {
  const KEY = '46'.repeat(32); // secret-scan: test-fixture (the EIP-155 example key)
  test('64 hex, 0x optional, any case; the reason never repeats the input', () => {
    expect(core.evmKeyProblem(` 0x${KEY} `)).toEqual({ key: `0x${KEY}` });
    expect(core.evmKeyProblem(KEY.toUpperCase())).toEqual({ key: `0x${KEY}` });
    expect(core.evmKeyProblem(`0X${KEY}`)).toEqual({ key: `0x${KEY}` });
    for (const bad of [KEY.slice(1), `${KEY}00`, 'g'.repeat(64), '']) {
      const r = core.evmKeyProblem(bad);
      expect(r).toEqual({ problem: 'the Sepolia private key must be 64 hex characters (0x optional)' });
    }
    expect(core.evmKeyProblem('0'.repeat(64))).toEqual({ problem: 'that is not a valid Sepolia private key' });
    expect(core.evmKeyProblem('f'.repeat(64))).toEqual({ problem: 'that is not a valid Sepolia private key' });
  });
});

describe('refusals', () => {
  const out = (over: Partial<core.OutFacts> = {}): core.OutFacts => ({ ready: true, isTestnet: true, timeout: 0, cap: 'within', amount: 2n * U,
    budget: { token: 3n * U, native: 12n }, usdtSpendable: 3n * U, pdexSpendable: 12n, units: { usdt: USDT, pdex: PDEX }, ...over });
  test('out: nothing when everything fits, exactly at the edge', () => {
    expect(core.outRefusals(out())).toEqual([]);
    expect(core.outRefusals(out({ cap: 'none' }))).toEqual([]);
  });
  test('out: each rule, readably', () => {
    expect(core.outRefusals(out({ isTestnet: false, timeout: 60 }))).toEqual(['this script runs on the testnet only']);
    expect(core.outRefusals(out({ ready: false }))).toEqual(['the readiness check did not say READY']);
    expect(core.outRefusals(out({ timeout: 60 }))).toEqual(['the configured timeout is 60; the testnet run expects timeout 0']);
    expect(core.outRefusals(out({ cap: 'over' }))).toEqual(['the amount is over the advisory cap for this direction']);
    expect(core.outRefusals(out({ amount: 0n }))).toEqual(['the amount rounds to nothing on Sepolia']);
    expect(core.outRefusals(out({ usdtSpendable: 3n * U - 1n }))).toEqual(['not enough tUSDT on Polkadex: the amount and the move fee need 3 tUSDT above the token minimum; 2.999999 tUSDT can be spent']);
    expect(core.outRefusals(out({ pdexSpendable: 11n }))).toEqual(['not enough PDEX for the network fee: 0.000000000012 PDEX (with the 20% buffer) above the existential deposit; 0.000000000011 PDEX can be spent']);
  });
  const inn = (over: Partial<core.InFacts> = {}): core.InFacts => ({ ready: true, isTestnet: true, timeout: 0, cap: 'none', amount: U,
    budget: { token: 2n * U, native: 10n ** 15n }, tokenBalance: 2n * U, ethBalance: 10n ** 15n, receivingStatus: 'none', units: { token: SUSDT, eth: ETH }, ...over });
  test('in: nothing when everything fits; each rule', () => {
    expect(core.inRefusals(inn())).toEqual([]);
    expect(core.inRefusals(inn({ receivingStatus: 'Liquid' }))).toEqual([]);
    expect(core.inRefusals(inn({ amount: 0n }))).toEqual(['the amount is zero']);
    expect(core.inRefusals(inn({ receivingStatus: 'Frozen' }))).toEqual(["the receiving Polkadex account's tUSDT is Frozen"]);
    expect(core.inRefusals(inn({ receivingStatus: 'Blocked' }))).toHaveLength(1);
    expect(core.inRefusals(inn({ tokenBalance: 0n }))).toEqual(['not enough tUSDT on Sepolia on Sepolia: the amount and the Sepolia move fee need 2 tUSDT on Sepolia; the account holds 0 tUSDT on Sepolia']);
    expect(core.inRefusals(inn({ ethBalance: 1n }))).toEqual(["not enough ETH for gas and the delivery fee: 0.001 ETH (gas at the signer's 25% headroom); the account holds 0.000000000000000001 ETH"]);
    expect(core.inRefusals(inn({ ready: false, cap: 'over' }))).toHaveLength(2);
  });
});

describe('fee placement (S7-4)', () => {
  const p = (debit: bigint | null, credit: bigint | null, fee = U) => core.feePlacement({ amount: 2n * U, fee, debit, credit });
  test('on top, out of the amount, none, and never a guess', () => {
    expect(p(3n * U, 2n * U)).toEqual({ placement: 'onTop', reason: 'the sender paid 3000000 and the recipient got 2000000: the fee was taken on top of the amount' });
    expect(p(2n * U, U)).toEqual({ placement: 'fromAmount', reason: 'the sender paid 2000000 and the recipient got 1000000: the fee was taken out of the amount' });
    expect(p(2n * U, 2n * U, 0n)).toEqual({ placement: 'noFee', reason: 'the sender paid 2000000 and the recipient got 2000000: no fee was expected and none was taken in this token' });
    expect(p(3n * U, 2n * U, 0n).placement).toBe('inconclusive');
    expect(p(2n * U, U, 0n).placement).toBe('inconclusive');
    expect(p(5n * U, 2n * U).reason).toBe('debit 5000000 and credit 2000000 match neither placement for amount 2000000 and fee 1000000 (other activity on either account?)');
    expect(p(null, U)).toEqual({ placement: 'inconclusive', reason: 'the sending debit or the receiving credit was not observed' });
    expect(p(U, null).placement).toBe('inconclusive');
  });
});

describe('outbound events (394 layout)', () => {
  const C = `0x${'ab'.repeat(32)}`;
  const ev = (method: string, data: unknown[], section = 'hyperFungibleToken') => ({ event: { section, method, data } });
  test('exactly one of each, or nothing', () => {
    const paid = ev('BridgeFeePaid', ['from', 'collector', '777', { Evm: 1 }, '1000000']);
    const sent = ev('TokenSent', ['from', '0xto', '2000000', { Evm: 1 }, C.toUpperCase().replace('0X', '0x')]);
    expect(core.outboundEventFacts([paid, sent, ev('Transfer', [], 'balances')])).toEqual({ fee: 1_000_000n, feeAsset: '777', collector: 'collector', sentAmount: 2_000_000n, commitment: C });
    expect(core.outboundEventFacts([])).toEqual({ fee: null, feeAsset: null, collector: null, sentAmount: null, commitment: null });
    expect(core.outboundEventFacts([sent, sent]).sentAmount).toBeNull();
    expect(core.outboundEventFacts([ev('BridgeFeePaid', ['f', 'c', 'a', 'd', 'not a number']), ev('TokenSent', ['f', 't', 'x', 'd', '0x12'])]))
      .toEqual({ fee: null, feeAsset: 'a', collector: 'c', sentAmount: null, commitment: null });
  });
});

const B = (sourceToken: bigint, destToken: bigint): Balances => ({ sourceToken, sourceGas: 10n, destToken, destGas: 20n });
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
const leg = (over: Partial<LegInput> = {}): LegInput => ({
  direction: 'out', run: 1, mode: 'send', units: { source: USDT, dest: SUSDT, sourceGas: PDEX, destGas: ETH }, sender: 'es-a', recipient: '0xb',
  amount: 2n * U, expectedReceived: 2n * U, tokenFee: U, deliveryFee: 0n, networkFee: 5n, events: { fee: U, feeAsset: '777', sentAmount: 2n * U },
  references: { approvals: [], send: '0xs', commitment: '0xc' }, before: B(10n * U, 0n), after: B(7n * U, 2n * U),
  times: { sentAt: T0, sourceFinalAt: T0 + 12_000, arrivedAt: T0 + 600_040, confirmedAt: T0 + 1_400_000 }, refused: [], error: null, notes: ['n'], ...over,
});

describe('legRecord', () => {
  test('a delivered leg: JSON-safe, observed fee, placement, seconds', () => {
    const r = core.legRecord(leg());
    expect(r.outcome).toBe('delivered');
    expect(r.route).toBe('Polkadex tUSDT to Sepolia');
    expect(r.amountSent).toEqual({ baseUnits: '2000000', text: '2 tUSDT' });
    expect(r.expectedReceived).toEqual({ baseUnits: '2000000', text: '2 tUSDT on Sepolia' });
    expect(r.fees).toEqual({ tokenFee: '1000000', tokenFeeText: '1 tUSDT', deliveryFee: '0', networkFeeEstimate: '5', eventFee: '1000000', eventFeeAsset: '777', eventSentAmount: '2000000' });
    expect(r.balances.before).toEqual({ sourceToken: '10000000', sourceGas: '10', destToken: '0', destGas: '20' });
    expect(r.observed).toEqual({ debit: '3000000', credit: '2000000', creditInSendingUnits: '2000000', feeObserved: '1000000', feeObservedText: '1 tUSDT' });
    expect(r.feePlacement.placement).toBe('onTop');
    expect(r.times).toEqual({ sentAt: '2026-11-20T12:00:00.000Z', sourceFinalAt: '2026-11-20T12:00:12.000Z', arrivedAt: '2026-11-20T12:10:00.040Z',
      confirmedAt: '2026-11-20T12:23:20.000Z', secondsToArrive: 600, secondsToConfirm: 1400 });
    expect(() => JSON.stringify(r)).not.toThrow();
  });
  test('every outcome', () => {
    const none = { sentAt: null, sourceFinalAt: null, arrivedAt: null, confirmedAt: null };
    expect(core.legRecord(leg({ refused: ['x'], error: 'e' })).outcome).toBe('refused');
    expect(core.legRecord(leg({ error: 'e', mode: 'dryRun' })).outcome).toBe('failed');
    expect(core.legRecord(leg({ mode: 'dryRun', times: none })).outcome).toBe('dryRun');
    expect(core.legRecord(leg({ times: { ...none, sentAt: T0, arrivedAt: T0 + 1000 } })).outcome).toBe('arrived');
    expect(core.legRecord(leg({ times: { ...none, sentAt: T0, confirmedAt: T0 + 1000 } })).outcome).toBe('confirmed');
    const quiet = core.legRecord(leg({ times: { ...none, sentAt: T0 } }));
    expect(quiet.outcome).toBe('notObserved');
    expect(quiet.feePlacement).toEqual({ placement: 'inconclusive', reason: 'nothing to compare: the leg is notObserved' });
    expect(quiet.times.secondsToArrive).toBeNull();
  });
  test('unobserved or lossy balances, no events, inbound route', () => {
    const r = core.legRecord(leg({ before: null, after: null, events: null, direction: 'in', units: { source: SUSDT, dest: USDT, sourceGas: ETH, destGas: PDEX } }));
    expect(r.route).toBe('Sepolia tUSDT on Sepolia to Polkadex');
    expect(r.observed).toEqual({ debit: null, credit: null, creditInSendingUnits: null, feeObserved: null, feeObservedText: null });
    expect(r.fees.eventFee).toBeNull();
    expect(r.fees.eventFeeAsset).toBeNull();
    expect(r.balances.after).toBeNull();
    const lossy = core.legRecord(leg({ units: { source: USDT, dest: { symbol: 'x', decimals: 18 }, sourceGas: PDEX, destGas: ETH }, after: B(7n * U, 1n) }));
    expect(lossy.observed.creditInSendingUnits).toBeNull();
    expect(lossy.feePlacement.placement).toBe('inconclusive');
    expect(core.legRecord(leg({ events: { fee: null, feeAsset: null, sentAmount: null } })).fees.eventSentAmount).toBeNull();
  });
});

describe('stats, evidence and summary', () => {
  test('stats', () => {
    expect(core.stats([])).toBeNull();
    expect(core.stats([3, 1, 2])).toEqual({ count: 3, min: 1, median: 2, max: 3 });
    expect(core.stats([4, 1, 2, 3])).toEqual({ count: 4, min: 1, median: 2.5, max: 4 });
  });
  const meta = (mode: 'dryRun' | 'send'): core.EvidenceMeta => ({
    createdAt: T0, mode, script: 's.mjs',
    network: { label: 'Polkadex testnet', genesis: '0xg', spec: 394, polkadexRpc: 'wss://user:pw@Node.Example/path?x=1', sepoliaRpc: 'https://rpc.example/path/more', sepoliaChainId: 1 }, // keyed-url: fixture (originOf drops the user part)
    accounts: { polkadex: 'es-a', sepolia: '0xb' }, readiness: { ok: true, lines: ['READY'] },
    options: { directions: ['out', 'in'], runs: 1, amount: { out: '2', in: '1' }, watchMinutes: 90 },
  });
  test('a sent run: ok only when every leg was delivered; endpoints keep only their host', () => {
    const legs = [core.legRecord(leg()), core.legRecord(leg({ direction: 'in', run: 1 }))];
    const e = core.evidence(meta('send'), legs);
    expect(e).toMatchObject({ kind: 'polkapool-bridge-roundtrip', version: 1, createdAt: '2026-11-20T12:00:00.000Z', ok: true, mode: 'send' });
    expect(e.network.polkadexRpc).toBe('wss://node.example');
    expect(e.network.sepoliaRpc).toBe('https://rpc.example');
    expect(e.summary.out).toEqual({ legs: 1, delivered: 1, arrived: 1, secondsToArrive: { count: 1, min: 600, median: 600, max: 600 },
      secondsToConfirm: { count: 1, min: 1400, median: 1400, max: 1400 }, placements: ['onTop'], answer: 'onTop' });
    expect(core.evidence(meta('send'), [...legs, core.legRecord(leg({ error: 'x' }))]).ok).toBe(false);
    expect(core.evidence(meta('send'), []).ok).toBe(false);
  });
  test('the answer needs every arrived leg to agree', () => {
    const mixed = core.evidence(meta('send'), [core.legRecord(leg()), core.legRecord(leg({ after: B(8n * U, U) }))]);
    expect(mixed.summary.out.placements).toEqual(['onTop', 'fromAmount']);
    expect(mixed.summary.out.answer).toBeNull();
    const unclear = core.evidence(meta('send'), [core.legRecord(leg({ after: B(1n, 1n) }))]);
    expect(unclear.summary.out.answer).toBeNull();
    expect(unclear.summary.in).toEqual({ legs: 0, delivered: 0, arrived: 0, secondsToArrive: null, secondsToConfirm: null, placements: [], answer: null });
  });
  test('a dry run is ok when nothing was refused', () => {
    const dry = core.legRecord(leg({ mode: 'dryRun' }));
    expect(core.evidence(meta('dryRun'), [dry]).ok).toBe(true);
    expect(core.evidence(meta('dryRun'), [core.legRecord(leg({ mode: 'dryRun', refused: ['no'] }))]).ok).toBe(false);
  });
  test('originOf, the file name, secrets', () => {
    expect(core.originOf('no url')).toBe('unparsed');
    expect(core.originOf('https://a.example')).toBe('https://a.example');
    expect(core.evidenceFileName(T0 + 123)).toBe('bridge-roundtrip-20261120T120000Z.json');
    const KEY = `0x${'46'.repeat(32)}`; // secret-scan: test-fixture
    expect(core.containsSecret(`{"k":"${KEY.slice(2).toUpperCase()}"}`, [KEY])).toBe(true);
    expect(core.containsSecret('a Word list here', ['word list'])).toBe(true);
    expect(core.containsSecret('abc', ['short', '  '])).toBe(false);
    expect(core.containsSecret('nothing here at all', [KEY, 'other words entirely'])).toBe(false);
    expect(core.containsSecret('0x12345678 seen', ['0x12345678'])).toBe(true);
  });
  test('the summary lines', () => {
    const none = { sentAt: null, sourceFinalAt: null, arrivedAt: null, confirmedAt: null };
    const legs = [
      core.legRecord(leg()),
      core.legRecord(leg({ direction: 'in', references: { approvals: [], send: '0xh', commitment: null }, times: { ...none, sentAt: T0, confirmedAt: T0 + 5000 }, before: null, error: 'boom', notes: [] })),
      core.legRecord(leg({ run: 2, refused: ['too little'], references: { approvals: [], send: null, commitment: null }, times: none, notes: [] })),
    ];
    const lines = core.summaryLines(core.evidence(meta('send'), legs), '/x/e.json');
    expect(lines).toEqual([
      'SENT: NOT OK, evidence in /x/e.json',
      'run 1 out (Polkadex tUSDT to Sepolia): delivered, sent 2 tUSDT, expected 2 tUSDT on Sepolia, move fee 1 tUSDT',
      '  send 0xs, delivery 0xc',
      '  observed fee 1 tUSDT: taken on top of the amount',
      '  arrived after 600 s, receipt after 1400 s',
      '  note: n',
      'run 1 in (Sepolia tUSDT to Polkadex): failed, sent 2 tUSDT, expected 2 tUSDT on Sepolia, move fee 1 tUSDT',
      '  send 0xh',
      '  arrived after - s, receipt after 5 s',
      '  error: boom',
      'run 2 out (Polkadex tUSDT to Sepolia): refused, sent 2 tUSDT, expected 2 tUSDT on Sepolia, move fee 1 tUSDT',
      '  observed fee 1 tUSDT: inconclusive',
      '  refused: too little',
      'out: 1/2 delivered; arrival 1 timed, min 600 s, median 600 s, max 600 s; receipt 1 timed, min 1400 s, median 1400 s, max 1400 s; fee taken on top of the amount',
      'in: 0/1 delivered; arrival none timed; receipt 1 timed, min 5 s, median 5 s, max 5 s; fee not settled by this run',
    ]);
    const dry = core.summaryLines(core.evidence(meta('dryRun'), [core.legRecord(leg({ mode: 'dryRun', before: null, references: { approvals: [], send: null, commitment: null }, times: none, notes: [] }))]), null);
    expect(dry[0]).toBe('DRY RUN: OK');
    expect(dry.at(-1)).toBe('out: 0/1 delivered; arrival none timed; receipt none timed; fee not settled by this run');
    const fromAmount = core.evidence(meta('send'), [core.legRecord(leg({ after: B(8n * U, U), times: { ...none, sentAt: T0, arrivedAt: T0 + 1000 } }))]);
    expect(core.summaryLines(fromAmount, null).at(-1)).toMatch(/fee taken out of the amount$/);
    const noFee = core.evidence(meta('send'), [core.legRecord(leg({ tokenFee: 0n, after: B(8n * U, 2n * U) }))]);
    expect(core.summaryLines(noFee, null).at(-1)).toMatch(/fee no fee taken in this token$/);
  });
});

describe('legacy EIP-155 transaction bytes', () => {
  // The example in EIP-155 itself: nonce 9, 20 gwei, 21000 gas, 1 ether to 0x3535..35, chain 1.
  const TX: core.LegacyTx = { nonce: 9n, gasPrice: 20_000_000_000n, gas: 21_000n, to: `0x${'35'.repeat(20)}`, value: 10n ** 18n, data: '0x', chainId: 1n };
  const R = 18515461264373351373200002665853028612451056578545711640558177340181847433846n;
  const S = 46948507304638947509940763649030358759909902576025900602547168820602576006531n;
  const word = (v: bigint) => core.hexBytes(v.toString(16).padStart(64, '0'));
  test('signing payload, its hash and the signed transaction match the EIP', () => {
    const payload = core.legacySigningPayload(TX);
    expect(core.bytesHex(payload)).toBe('0xec098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080018080');
    expect(core.bytesHex(keccak_256(payload))).toBe('0xdaf5a779ae972f972197303d7b574746c7ef83eadac0f2791ad23db92e4c8e53');
    expect(core.legacySignedTx(TX, { r: word(R), s: word(S), recovery: 0 })).toBe('0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83');
  });
  test('r and s lose leading zero bytes; v carries the chain and the recovery bit', () => {
    const raw = core.legacySignedTx({ ...TX, chainId: 11_155_111n }, { r: word(1n), s: word(0x80n), recovery: 1 });
    // v = 11155111 * 2 + 36 = 0x01546d72, r = 0x01 (one byte below 0x80, no prefix), s = 0x80.
    expect(raw.endsWith('8401546d72018180')).toBe(true);
  });
  test('rlp: the spec cases', () => {
    const r = (x: core.RlpItem) => core.bytesHex(core.rlp(x));
    const str = (s: string) => new TextEncoder().encode(s);
    expect(r(str('dog'))).toBe('0x83646f67');
    expect(r([str('cat'), str('dog')])).toBe('0xc88363617483646f67');
    expect(r(new Uint8Array(0))).toBe('0x80');
    expect(r([])).toBe('0xc0');
    expect(r(new Uint8Array([0x0f]))).toBe('0x0f');
    expect(r(new Uint8Array([0x80]))).toBe('0x8180');
    expect(r(str('Lorem ipsum dolor sit amet, consectetur adipisicing elit'))).toMatch(/^0xb838/);
    expect(r([str('Lorem ipsum dolor sit amet, consectetur adipisicing elit')])).toMatch(/^0xf83ab838/);
    expect(r(core.bigBytes(1024n))).toBe('0x820400');
  });
  test('refuses bad input', () => {
    expect(() => core.hexBytes('0x1')).toThrow('hex');
    expect(() => core.hexBytes('zz')).toThrow('hex');
    expect(() => core.bigBytes(-1n)).toThrow('negative');
    expect(core.bigBytes(0n)).toEqual(new Uint8Array(0));
    expect(() => core.legacySigningPayload({ ...TX, to: '0x35' })).toThrow('to');
    expect(() => core.legacySignedTx(TX, { r: new Uint8Array(31), s: word(S), recovery: 0 })).toThrow('signature');
    expect(() => core.legacySignedTx(TX, { r: word(R), s: new Uint8Array(33), recovery: 0 })).toThrow('signature');
    expect(() => core.legacySignedTx(TX, { r: word(R), s: word(S), recovery: 2 })).toThrow('signature');
  });
});

describe('S7 review fixes (core)', () => {
  const REPO = join(new URL('.', import.meta.url).pathname, '..', '..');
  test('L2: a fee that was expected but not seen in this token is never "no fee"', () => {
    const r = core.feePlacement({ amount: 2n * U, fee: U, debit: 2n * U, credit: 2n * U });
    expect(r.placement).toBe('inconclusive');
    expect(r.reason).toBe('the sender paid 2000000 and the recipient got 2000000, but a fee of 1000000 was expected: it may have been taken in another asset (PDEX), so no placement is claimed');
  });
  test('L4: urls in any text keep only scheme and host', () => {
    const t = 'could not connect to wss://user:pw@Node.Example/p?key=1, then https://a.example/x/y.'; // keyed-url: fixture (redactUrls drops the user part, path and query)
    expect(core.redactUrls(t)).toBe('could not connect to wss://node.example, then https://a.example.');
    expect(core.redactUrls('no url here')).toBe('no url here');
    const noisy = core.legRecord(leg({ error: 'boom wss://u:k@h.example/p', notes: ['see https://r.example/key/abc'], refused: ['x wss://h2.example/q'] })); // keyed-url: fixture
    expect(JSON.stringify(noisy)).not.toMatch(/key\/abc|u:k|\/q|\/p"/);
    expect(noisy.error).toBe('boom wss://h.example');
    const m = { createdAt: T0, mode: 'dryRun' as const, script: 's', network: { label: 'l', genesis: null, spec: null, polkadexRpc: 'wss://a.example', sepoliaRpc: 'https://b.example', sepoliaChainId: 1 },
      accounts: { polkadex: 'a', sepolia: 'b' }, readiness: { ok: false, lines: ['could not connect to wss://x:y@h.example/secret'] }, options: { directions: ['out' as const], runs: 1, amount: { out: '2', in: '1' }, watchMinutes: 1 } }; // keyed-url: fixture
    expect(core.evidence(m, []).readiness.lines).toEqual(['could not connect to wss://h.example']);
  });
  test('L4: the banner shows hosts only', () => {
    const o = { ...core.parseArgs([], D), rpc: 'wss://user:pw@n.example/k', sepoliaRpc: 'https://s.example/v3/key' }; // keyed-url: fixture
    expect(core.bannerLine(o, 'Sepolia')).toBe('Polkadex wss://n.example, Sepolia https://s.example; 1 run(s) of out then in; watch 90 min');
  });
  test('L7: the signer cost of a transaction is the estimate with 25% headroom on gas and on price', () => {
    expect(core.SIGNER_HEADROOM).toBe(25);
    expect(core.signerCost(1000n)).toBe(1563n);
    expect(core.signerCost(0n)).toBe(0n);
  });
  test('L1: the genesis the node reports must be the configured one', () => {
    expect(core.genesisProblem('0xAB', '0xab')).toBeNull();
    expect(core.genesisProblem('0x01', '0x02')).toBe('connected to a chain with genesis 0x01 but the testnet genesis is 0x02');
    expect(core.genesisProblem('0x01', null)).toBe('the testnet genesis is not configured');
  });
  test('L6: the evidence file name pattern is ignored by git', () => {
    const ignore = readFileSync(join(REPO, '.gitignore'), 'utf8').split('\n');
    expect(ignore).toContain('bridge-roundtrip-*.json');
    expect(core.evidenceFileName(T0)).toMatch(/^bridge-roundtrip-.*\.json$/);
  });
  test('L3: the run sheet names the branch and the tUSDT needed for the runs', () => {
    const t = readFileSync(join(REPO, 'docs/TESTING-BRIDGE.md'), 'utf8');
    const sheet = t.slice(t.indexOf('## Scripted round trip'));
    for (const needle of ['git checkout feat/s7-live-roundtrip', 'about 22 tUSDT', 'each run costs 2 tUSDT', 'bridge-roundtrip-*.json', 'transaction hash']) expect(sheet, needle).toContain(needle);
    expect(sheet).not.toContain('about 21 tUSDT');
  });
});

describe('ready for the CEO run (#104, #168)', () => {
  const REPO = join(new URL('.', import.meta.url).pathname, '..', '..');
  const ADDR = 'esqzkJpnyCLyW6YsBuo4rZCxXyR3J8SAyK16kSJJp6zhPZfhg';
  const SEP = `0x${'Ab'.repeat(20)}`;
  test('a dry run can be given both addresses, so it reads no secret; the relayer window is bounded', () => {
    const o = core.parseArgs(['--polkadex-address', ADDR, '--sepolia-address', SEP, '--relayer-hours', '168'], D);
    expect(o).toMatchObject({ polkadexAddress: ADDR, sepoliaAddress: SEP.toLowerCase(), relayerHours: 168, errors: [] });
    const bad = (argv: string[]) => core.parseArgs(argv, D).errors;
    expect(bad(['--polkadex-address', '0x12'])).toEqual(['--polkadex-address must be an SS58 address']);
    expect(bad(['--sepolia-address', '0x12'])).toEqual(['--sepolia-address must be 0x and 40 hex characters']);
    expect(bad(['--relayer-hours', '0'])).toEqual(['--relayer-hours must be a whole number from 1 to 720']);
    expect(bad(['--relayer-hours', '721'])).toHaveLength(1);
  });
  test('the relayer must have delivered within --relayer-max-age-hours (default 24, 1 to 720)', () => {
    expect(core.LIMITS.relayerMaxAgeHours).toBe(24);
    expect(core.parseArgs([], D).relayerMaxAgeHours).toBe(24);
    expect(core.parseArgs(['--relayer-max-age-hours', '1'], D)).toMatchObject({ relayerMaxAgeHours: 1, errors: [] });
    expect(core.parseArgs(['--relayer-max-age-hours', '720'], D)).toMatchObject({ relayerMaxAgeHours: 720, errors: [] });
    const bad = (argv: string[]) => core.parseArgs(argv, D).errors;
    expect(bad(['--relayer-max-age-hours', '0'])).toEqual(['--relayer-max-age-hours must be a whole number from 1 to 720']);
    expect(bad(['--relayer-max-age-hours', '721'])).toHaveLength(1);
    expect(bad(['--relayer-max-age-hours', '1.5'])).toHaveLength(1);
    expect(bad(['--relayer-max-age-hours'])).toEqual(['--relayer-max-age-hours needs a value']);
    expect(core.USAGE).toContain('--relayer-max-age-hours <1-720>');
  });
  test('secrets come from the hidden prompt, with two named environment variables as the fallback, never a file or an argument', () => {
    expect(core.SECRET_ENV).toEqual({ polkadex: 'POLKAPOOL_RT_POLKADEX_SECRET', sepolia: 'POLKAPOOL_RT_SEPOLIA_KEY' });
    expect(core.USAGE).toContain('secrets are asked for at a hidden prompt; as a fallback they may come from');
    expect(core.USAGE.indexOf('hidden prompt')).toBeLessThan(core.USAGE.indexOf('POLKAPOOL_RT_POLKADEX_SECRET'));
    expect(core.USAGE).toContain('POLKAPOOL_RT_POLKADEX_SECRET');
    expect(core.USAGE).toContain('POLKAPOOL_RT_SEPOLIA_KEY');
    expect(core.USAGE).toContain('never a file');
    expect(core.USAGE).toContain('--polkadex-address');
    expect(core.USAGE).toContain('typed confirmation');
  });
  test('the chain must be Polkadex Soak Testnet 3 on runtime 394', () => {
    expect(core.EXPECTED_CHAIN).toEqual({ name: 'Polkadex Soak Testnet 3', spec: 394 });
    expect(core.chainProblems({ name: 'Polkadex Soak Testnet 3', spec: 394 })).toEqual([]);
    expect(core.chainProblems({ name: 'Other', spec: 395 })).toEqual([
      'the chain is "Other", not "Polkadex Soak Testnet 3"',
      'the runtime is 395, not 394; the script was reviewed for runtime 394',
    ]);
  });
  test('base units of a typed amount, exact or null', () => {
    expect(core.baseUnits('2', 6)).toBe(2n * U);
    expect(core.baseUnits('0.5', 6)).toBe(U / 2n);
    expect(core.baseUnits('.25', 6)).toBe(U / 4n);
    expect(core.baseUnits('3.', 6)).toBe(3n * U);
    expect(core.baseUnits('1.0000001', 6)).toBeNull();
    expect(core.baseUnits('1,5', 6)).toBeNull();
  });
  test('with no live cap (null), every live run is refused; a dry run is not', () => {
    const none = { perLeg: null };
    expect(core.capRefusals(core.parseArgs(['--send'], D), USDT, none)).toEqual(['no live cap is set for this script yet (DECISIONS 274): a live run is refused until one is chosen']);
    expect(core.capRefusals(core.parseArgs([], D), USDT, none)).toEqual([]);
  });
  test('the live cap is 5 tUSDT per leg (CEO, 2026-12-10, DECISIONS 279): 2 and 5 pass, 6 is refused', () => {
    expect(core.LIVE_CAP).toEqual({ perLeg: '5' });
    expect(core.capRefusals(core.parseArgs(['--send', '--amount', '2'], D), USDT)).toEqual([]);
    expect(core.capRefusals(core.parseArgs(['--send', '--amount', '5'], D), USDT)).toEqual([]);
    expect(core.capRefusals(core.parseArgs(['--send', '--amount-out', '6'], D), USDT)).toEqual(['the out amount 6 tUSDT is over the live cap of 5 tUSDT per leg']);
    expect(core.capRefusals(core.parseArgs(['--send', '--amount', '6'], D), USDT)).toEqual([
      'the out amount 6 tUSDT is over the live cap of 5 tUSDT per leg',
      'the in amount 6 tUSDT is over the live cap of 5 tUSDT per leg',
    ]);
  });
  test('with a cap, each leg over it is refused by name', () => {
    const cap = { perLeg: '2' };
    expect(core.capRefusals(core.parseArgs(['--send'], D), USDT, cap)).toEqual([]);
    expect(core.capRefusals(core.parseArgs(['--send', '--amount', '2.000001'], D), USDT, cap)).toEqual([
      'the out amount 2.000001 tUSDT is over the live cap of 2 tUSDT per leg',
      'the in amount 2.000001 tUSDT is over the live cap of 2 tUSDT per leg',
    ]);
    expect(core.capRefusals(core.parseArgs(['--send', '--direction', 'in', '--amount-in', '0.0000001'], D), USDT, cap)).toEqual(['the in amount 0.0000001 tUSDT is over the live cap of 2 tUSDT per leg']);
  });
  test('the typed confirmation names the total the run sends', () => {
    expect(core.confirmPhrase(core.parseArgs([], D), USDT)).toBe('SEND 3 tUSDT');
    expect(core.confirmPhrase(core.parseArgs(['--runs', '10'], D), USDT)).toBe('SEND 30 tUSDT');
    expect(core.confirmPhrase(core.parseArgs(['--direction', 'out', '--amount', '0.5'], D), USDT)).toBe('SEND 0.5 tUSDT');
    expect(core.confirmPhrase({ directions: ['out'], amount: { out: '1.0000001', in: '1' }, runs: 1 }, USDT)).toBe('SEND 0 tUSDT');
  });
  const meta = (mode: 'dryRun' | 'send', checks?: core.Checks): core.EvidenceMeta => ({
    createdAt: T0, mode, script: 's.mjs',
    network: { label: 'Polkadex testnet', genesis: '0xg', spec: 394, polkadexRpc: 'wss://n.example', sepoliaRpc: 'https://s.example', sepoliaChainId: 1 },
    accounts: { polkadex: 'es-a', sepolia: '0xb' }, readiness: { ok: true, lines: ['READY'] },
    options: { directions: ['out', 'in'], runs: 1, amount: { out: '2', in: '1' }, watchMinutes: 90 }, ...(checks ? { checks } : {}),
  });
  const dryLeg = () => core.legRecord(leg({ mode: 'dryRun', times: { sentAt: null, sourceFinalAt: null, arrivedAt: null, confirmedAt: null }, notes: [] }));
  test('the checks: a live run is allowed only with no problem and no live-only refusal', () => {
    const ok = core.checks({ lines: ['l'], problems: [], liveOnly: [], confirmation: 'SEND 3 tUSDT', relayer: [{ direction: 'out' }], keys: 'none' });
    expect(ok).toEqual({ lines: ['l'], problems: [], live: { allowed: true, refusals: [], confirmation: 'SEND 3 tUSDT' }, relayer: [{ direction: 'out' }], keys: 'none' });
    const off = core.checks({ lines: [], problems: ['p'], liveOnly: ['status off'], confirmation: 'SEND 3 tUSDT', relayer: [], keys: 'environment' });
    expect(off.live).toEqual({ allowed: false, refusals: ['p', 'status off'], confirmation: 'SEND 3 tUSDT' });
  });
  test('the evidence keeps the checks, hosts only; a dry run with a problem is not ok, a live-only refusal is said', () => {
    const c = core.checks({ lines: ['see https://k.example/v3/key'], problems: [], liveOnly: ['status off at https://s.example/path'], confirmation: 'SEND 3 tUSDT', relayer: [], keys: 'none' }); // keyed-url: fixture
    const e = core.evidence(meta('dryRun', c), [dryLeg()]);
    expect(e.ok).toBe(true);
    expect(e.checks).toMatchObject({ lines: ['see https://k.example'], live: { allowed: false, refusals: ['status off at https://s.example'] } });
    expect(core.summaryLines(e, null).at(-1)).toBe('A live run (--send) would be refused now: status off at https://s.example');
    const bad = core.checks({ lines: [], problems: ['the relayer check for out (Polkadex to Sepolia) is WAITING'], liveOnly: [], confirmation: 'SEND 3 tUSDT', relayer: [], keys: 'none' });
    const eb = core.evidence(meta('dryRun', bad), [dryLeg()]);
    expect(eb.ok).toBe(false);
    expect(core.summaryLines(eb, null).slice(-2)).toEqual(['problem: the relayer check for out (Polkadex to Sepolia) is WAITING',
      'A live run (--send) would be refused now: the relayer check for out (Polkadex to Sepolia) is WAITING']);
    const good = core.checks({ lines: [], problems: [], liveOnly: [], confirmation: 'SEND 3 tUSDT', relayer: [], keys: 'none' });
    expect(core.summaryLines(core.evidence(meta('dryRun', good), [dryLeg()]), null).at(-1)).toBe('A live run (--send) would send the legs above after you type: SEND 3 tUSDT');
    const sent = core.evidence(meta('send', bad), [core.legRecord(leg())]);
    expect(sent.ok).toBe(true);
    expect(core.summaryLines(sent, null).some((l) => l.startsWith('A live run'))).toBe(false);
    expect(core.evidence(meta('dryRun'), [dryLeg()]).checks).toBeNull();
  });
  test('a relayer report problem in the evidence keeps hosts only: an --rpc address may carry a key', () => {
    const relayer = [{ direction: 'out', problem: 'connection to wss://user:pw@node.example/key/abc failed' }, { direction: 'in', problem: null }, { direction: 'x' }]; // keyed-url: fixture
    const c = core.checks({ lines: [], problems: [], liveOnly: [], confirmation: 'SEND 3 tUSDT', relayer, keys: 'none' });
    const e = core.evidence(meta('dryRun', c), [dryLeg()]);
    expect(e.checks!.relayer).toEqual([{ direction: 'out', problem: 'connection to wss://node.example failed' }, { direction: 'in', problem: null }, { direction: 'x' }]);
    expect(JSON.stringify(e)).not.toMatch(/user:pw|key\/abc/);
    expect(relayer[0]!.problem).toContain('key/abc');
  });
  test('the run sheet: branch, the dry run first with addresses, the relayer check, keys, the cap and the evidence file', () => {
    const t = readFileSync(join(REPO, 'docs/TESTING-BRIDGE.md'), 'utf8');
    const sheet = t.slice(t.indexOf('## Scripted round trip'));
    for (const needle of ['git checkout feat/s7-live-roundtrip-2', '--polkadex-address "$PDX" --sepolia-address "$SEP"', 'Relayer check', 'POLKAPOOL_RT_POLKADEX_SECRET',
      'POLKAPOOL_RT_SEPOLIA_KEY', 'SEND 3 tUSDT', 'DECISIONS 274', 'Polkadex Soak Testnet 3', 'runtime 394', '--relayer-hours', '--relayer-max-age-hours', 'read again just before']) {
      expect(sheet, needle).toContain(needle);
    }
    expect(sheet).not.toContain('DECISIONS 273');
    // The hidden prompt comes first; the variables are the fallback, set in a subshell so Ctrl-C cannot leave them set.
    expect(sheet.indexOf('hidden prompt')).toBeLessThan(sheet.indexOf('POLKAPOOL_RT_POLKADEX_SECRET'));
    const block = /```sh\n(\([^`]*\))\n```/.exec(sheet.slice(sheet.indexOf('POLKAPOOL_RT_POLKADEX_SECRET')));
    expect(block, 'the variable block is one subshell').not.toBeNull();
    const sub = block![1]!;
    expect(sub.startsWith('(\n  read -rs ')).toBe(true);
    for (const needle of ["read -rs 'POLKAPOOL_RT_POLKADEX_SECRET?", "read -rs 'POLKAPOOL_RT_SEPOLIA_KEY?", 'export POLKAPOOL_RT_POLKADEX_SECRET POLKAPOOL_RT_SEPOLIA_KEY',
      'node --experimental-strip-types scripts/spikes/bridge-live-roundtrip.mjs']) expect(sub, needle).toContain(needle);
    expect(sub.indexOf('read -rs')).toBeLessThan(sub.indexOf('export'));
    expect(sub.indexOf('export')).toBeLessThan(sub.indexOf('node '));
    expect(sub.endsWith('\n)')).toBe(true);
    expect(sheet).not.toMatch(/[\u2013\u2014]/);
    expect(sheet).not.toContain('git checkout feat/s7-live-roundtrip\n');
  });
});
