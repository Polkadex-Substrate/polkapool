// The Mac pool dry-run script, offline: argument rules, the report built
// through the same ChainSession interface the Pool screen uses (here the
// fake), and the dry-run fallbacks. The live run is in docs/TESTING-M3.md.

import type { AddPlan, RemovePlan } from '../../src/core/pool/plan.ts';
import { describe, expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { dryRunReport, parseArgs, tryDryRun } from '../../scripts/spikes/pool-dry-run.mjs';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { LP_SUPPLY, fakeSession, flush } from '../helpers/fakeSession.ts';
import { plain } from '../helpers/nb.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ADDR = encodeSs58(Uint8Array.from({ length: 32 }, () => 3), hash);
type Opts = { address: string; amount: string; side: 'PDEX' | 'USDT'; percent: number; shares: string | null; protectionBps: number };

describe('arguments', () => {
  test('defaults: deposit 1 tUSDT, withdraw 25%, 0.5%, the testnet endpoint', () => {
    expect(parseArgs([ADDR])).toEqual({ address: ADDR, rpc: 'wss://polkadex-testnet.polkadex.ee', amount: '1', side: 'USDT', percent: 25, shares: null, protectionBps: 50, errors: [] });
    expect(parseArgs([ADDR, '--pdex', '5', '--percent', '100', '--protection', '100', '--rpc', 'wss://x'])).toMatchObject({ side: 'PDEX', amount: '5', percent: 100, protectionBps: 100, rpc: 'wss://x' });
    expect(parseArgs([ADDR, '--usdt', '2', '--shares', '2363'])).toMatchObject({ side: 'USDT', amount: '2', shares: '2363' });
  });
  test('refuses what it cannot use, readably', () => {
    expect(parseArgs([]).errors).toEqual(['give the Polkadex address to build the pool calls for']);
    expect(parseArgs([ADDR, '--protection', '900']).errors[0]).toMatch(/--protection must be 0 to 500/);
    expect(parseArgs([ADDR, '--percent', '0']).errors).toEqual(['--percent must be a whole number from 1 to 100']);
    expect(parseArgs([ADDR, '--shares', '1.5']).errors).toEqual(['--shares must be a whole number of pool shares']);
    expect(parseArgs([ADDR, '--nope']).errors).toEqual(['unknown option --nope']);
    expect(parseArgs([ADDR, 'extra']).errors).toEqual(['unexpected argument extra']);
    expect(parseArgs([ADDR, '--usdt']).errors).toEqual(['--usdt needs a value']);
  });
});

async function report(o: Parameters<typeof fakeSession>[0], opts: Partial<Opts> = {}) {
  const f = fakeSession(o);
  const p = dryRunReport(f.session, { address: ADDR, amount: '1', side: 'USDT', percent: 25, shares: null, protectionBps: 50, ...opts }, hash);
  await flush(1);
  f.emitHead(77);
  return p;
}

describe('the report', () => {
  test('a pool with no shares at all is reported, not a crash (typing showed positionOf can be null)', async () => {
    const r = await report({ lpSupply: 0n, held: 0n });
    expect(r.lines.join('\n')).toMatch(/pool has no shares/);
  });
  test('an address with 1% of the pool: both calls, expected figures, fees, verdicts', async () => {
    const r = await report({ held: LP_SUPPLY / 100n });
    const text = r.lines.join('\n');
    expect(r.ok).toBe(true);
    expect(plain(text)).toMatch(/pool at #77: 2,227.222222 PDEX and 399.110075 tUSDT; total pool shares 942,809,041,582 \(token 256008\)/);
    expect(plain(text)).toMatch(/holds 9,428,090,415 pool shares \(0.99% of the pool\)/);
    expect(plain(text)).toMatch(/cross-check: unavailable \(single-source mode/);
    expect(plain(text)).toMatch(/DEPOSIT 1 tUSDT at price protection 0.5%/);
    expect(plain(text)).toMatch(/add_liquidity\(Native, \{"WithId":"777001"\}, amount1_desired 5580471057319, amount2_desired 1000000, /);
    expect(plain(text)).toMatch(/call data: 0x2e01/);
    expect(plain(text)).toMatch(/WITHDRAW 2,357,022,603 pool shares \(25% of the holding\)/);
    expect(plain(text)).toMatch(/remove_liquidity\(Native, \{"WithId":"777001"\}, lp_token_burn 2357022603, /);
    expect(plain(text)).toMatch(/at most 942,385,729,964 of all pool shares can ever leave/);
    expect(plain(text)).toMatch(/call data: 0x2e02/);
    expect(plain(text)).toMatch(/network fee \(paymentInfo\): 0.019408 PDEX/);
    expect(r.addIssue).toBeNull();
    expect(r.removeIssue).toBeNull();
  });
  test('an address with no shares: the withdrawal is built for illustration and the verdict says no', async () => {
    const r = await report({});
    const text = r.lines.join('\n');
    expect(r.ok).toBe(true);
    expect(plain(text)).toMatch(/WITHDRAW 2,363 pool shares \(illustration/);
    expect(r.removeIssue?.code).toBe('noShares');
  });
  test('exact shares beyond what the pool may give: the guard names it', async () => {
    const r = await report({ held: LP_SUPPLY - 100n }, { shares: String(LP_SUPPLY - 100n) });
    expect(r.removeIssue?.code).toBe('reserveLeft');
    expect(r.lines.join('\n')).toMatch(/would NOT open the wallet: You cannot withdraw that much from the pool/);
  });
  test('more shares than the supply are capped to the supply for the illustration', async () => {
    const r = await report({ held: 10n }, { shares: String(LP_SUPPLY * 2n) });
    expect(r.lines.join('\n')).toMatch(/WITHDRAW 942,809,041,582 pool shares/);
    expect(r.removeIssue?.code).toBe('moreThanHeld');
  });
  test('a deposit too small, an empty wallet, a fee that cannot be estimated', async () => {
    const tiny = await report({}, { side: 'USDT', amount: '0.000001' });
    expect(tiny.ok).toBe(false);
    expect(tiny.lines.join('\n')).toMatch(/FAIL plan: .*\[tooSmall\]/);
    const empty = await report({ balances: { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } } }, { side: 'PDEX', amount: '5' });
    expect(empty.addIssue?.code).toBe('feeShort');
    const f = fakeSession({});
    f.session.estimateFee = async () => { throw new Error('no'); };
    const p = dryRunReport(f.session, { address: ADDR, amount: '1', side: 'USDT', percent: 25, shares: null, protectionBps: 50 }, hash);
    await flush(1);
    f.emitHead(5);
    const r = await p;
    expect(r.lines.join('\n')).toMatch(/network fee: could not be estimated \(no\)/);
    expect(r.addIssue?.code).toBe('feeFailed');
  });
  test('bad address, bad amount and no pool stop with FAIL', async () => {
    const f = fakeSession();
    expect((await dryRunReport(f.session, { address: '0x12', amount: '1', side: 'USDT', percent: 25, shares: null, protectionBps: 50 }, hash)).lines[0]).toMatch(/FAIL address/);
    expect((await dryRunReport(f.session, { address: ADDR, amount: '1,5', side: 'USDT', percent: 25, shares: null, protectionBps: 50 }, hash)).lines[0]).toBe('FAIL amount: grammar');
    const none = await report({ lpSupply: null });
    expect(none.ok).toBe(false);
    expect(none.lines.join('\n')).toMatch(/FAIL pool: no PDEX\/USDT pool/);
  });
});

describe('dry run fallbacks', () => {
  const method = { toHex: () => '0x' };
  const txOf = (signs: string[]) => ({ method, signFake: () => signs.push('fake'), toHex: () => '0xsigned' });
  const tx = (api: Record<string, unknown>) => ({ ...api, tx: { assetConversion: { addLiquidity: () => api.__tx, removeLiquidity: () => api.__tx } } });
  const add: AddPlan = { kind: 'add', pair: ['Native', { WithId: '777001' }], pdexDesired: 1n, usdtDesired: 1n, pdexMin: 1n, usdtMin: 1n, expectedPdex: 1n, expectedUsdt: 1n, expectedShares: 101n, mintTo: ADDR };
  const remove: RemovePlan = { kind: 'remove', pair: ['Native', { WithId: '777001' }], shares: 1n, pdexMin: 1n, usdtMin: 1n, expectedPdex: 1n, expectedUsdt: 1n, withdrawTo: ADDR };
  test('DryRunApi when the runtime has it', async () => {
    const api = tx({ __tx: txOf([]), call: { dryRunApi: { dryRunCall: async () => ({ toHuman: () => ({ Ok: {} }) }) } } });
    expect(await tryDryRun(api, ADDR, add)).toMatch(/^deposit: DryRunApi.dry_run_call: \{"Ok"/);
  });
  test('system_dryRun with a fake signature; refusal reported; neither offered', async () => {
    const signs: string[] = [];
    const base = { __tx: txOf(signs), call: {}, genesisHash: '0xg', runtimeVersion: {}, query: { system: { account: async () => ({ nonce: 0 }) } } };
    const ok = tx({ ...base, rpc: { system: { dryRun: async () => ({ toHuman: () => ({ Err: { Invalid: 'BadProof' } }) }) } } });
    expect(await tryDryRun(ok, ADDR, remove)).toMatch(/^withdrawal: system_dryRun: .*BadProof.*\(expected: the script has no key/);
    const plain = tx({ ...base, rpc: { system: { dryRun: async () => ({ toHuman: () => ({ Ok: { Ok: null } }) }) } } });
    expect(await tryDryRun(plain, ADDR, remove)).toBe('withdrawal: system_dryRun: {"Ok":{"Ok":null}}');
    const refused = tx({ ...base, rpc: { system: { dryRun: async () => { throw new Error('Method not found'); } } } });
    expect(await tryDryRun(refused, ADDR, add)).toMatch(/not allowed by this node \(Method not found\)/);
    expect(await tryDryRun(tx({ ...base, rpc: { system: {} } }), ADDR, add)).toBe('deposit: dry run: the node offers neither DryRunApi nor system_dryRun');
  });
});
