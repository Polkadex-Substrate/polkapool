// The Mac dry-run script, offline: argument rules, the report built through
// the same ChainSession interface the Swap screen uses (here the fake), and
// the dry-run fallbacks. The live run is the CEO checklist (docs/TESTING-M2.md).

import { describe, expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { dryRunReport, parseArgs, tryDryRun } from '../../scripts/spikes/swap-dry-run.mjs';
import type { SwapPlan } from '../../src/chain/swapTx.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { P, R_PDEX, R_USDT, fakeSession, flush } from '../helpers/fakeSession.ts';
import { plain } from '../helpers/nb.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ADDR = encodeSs58(Uint8Array.from({ length: 32 }, () => 3), hash);

describe('arguments', () => {
  test('defaults: 10 PDEX, 0.5%, the testnet endpoint', () => {
    expect(parseArgs([ADDR])).toEqual({ address: ADDR, rpc: 'wss://polkadex-testnet.polkadex.ee', amount: '10', from: 'PDEX', protectionBps: 50, errors: [] });
    expect(parseArgs([ADDR, '--usdt', '5', '--protection', '100', '--rpc', 'wss://x'])).toMatchObject({ from: 'USDT', amount: '5', protectionBps: 100, rpc: 'wss://x' });
  });
  test('refuses what it cannot use, readably', () => {
    expect(parseArgs([]).errors).toEqual(['give the Polkadex address to build the swap for']);
    expect(parseArgs([ADDR, '--protection', '900']).errors[0]).toMatch(/--protection must be 0 to 500/);
    expect(parseArgs([ADDR, '--nope']).errors).toEqual(['unknown option --nope']);
    expect(parseArgs([ADDR, 'extra']).errors).toEqual(['unexpected argument extra']);
    expect(parseArgs([ADDR, '--pdex']).errors).toEqual(['--pdex needs a value']);
  });
});

async function report(o: Parameters<typeof fakeSession>[0], opts: Partial<{ address: string; amount: string; from: 'PDEX' | 'USDT'; protectionBps: number }> = {}) {
  const f = fakeSession(o);
  const p = dryRunReport(f.session, { address: ADDR, amount: '10', from: 'PDEX', protectionBps: 50, ...opts }, hash);
  await flush(1);
  f.emitHead(77);
  return p;
}

describe('the report', () => {
  test('10 PDEX: consistent quote, minimum received, call data, fee, pre-flight verdict', async () => {
    const r = await report({});
    const text = r.lines.join('\n');
    expect(r.ok).toBe(true);
    expect(plain(text)).toMatch(/quote: 10 PDEX -> \d+\.\d+ tUSDT .* MATCH/);
    expect(plain(text)).toMatch(/cross-check: unavailable \(single-source mode/);
    expect(plain(text)).toMatch(/you receive at least/);
    expect(plain(text)).toMatch(/call data: 0x2e03/);
    expect(plain(text)).toMatch(/network fee \(paymentInfo\): 0.019408 PDEX/);
    expect(plain(text)).toMatch(/pre-flight: the app would open the wallet/);
  });
  test('an empty wallet: the pre-flight says exactly what the app would say', async () => {
    const r = await report({ balances: { native: { free: 0n, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } } });
    expect(r.issue?.code).toBe('notEnough');
    expect(r.lines.join('\n')).toMatch(/would NOT open the wallet: Not enough PDEX/);
  });
  test('tUSDT to PDEX', async () => {
    const r = await report({}, { from: 'USDT', amount: '1' });
    expect(plain(r.lines.join('\n'))).toMatch(/quote: 1 tUSDT -> \d+\.\d+ PDEX/);
  });
  test('a lying node: mismatch, exit status not OK', async () => {
    const r = await report({ quoteOffset: 1n });
    expect(r.ok).toBe(false);
    expect(r.lines.join('\n')).toMatch(/FAIL plan: quote does not match/);
  });
  test('a far-off reference that is also stale reads as stale, as in the app (the script left referenceAgeBlocks out)', async () => {
    const skew = await report({ crossCheck: { result: 'match', reference: { number: 1, reserves: [R_PDEX * 2n, R_USDT] } } });
    expect(skew.issue?.code).toBe('referenceStale');
  });
  test('bad address and bad amount stop before any read', async () => {
    const f = fakeSession();
    expect((await dryRunReport(f.session, { address: '0x12', amount: '10', from: 'PDEX', protectionBps: 50 }, hash)).lines[0]).toMatch(/FAIL address/);
    expect((await dryRunReport(f.session, { address: ADDR, amount: '1,5', from: 'PDEX', protectionBps: 50 }, hash)).lines[0]).toBe('FAIL amount: grammar');
  });
  test('no price for the amount', async () => {
    const r = await report({ reserves: [10n * P, 5n] }, { from: 'USDT', amount: '0.00001' });
    expect(r.ok).toBe(true);
    const r2 = await report({ reserves: [10n, 10n] }, { amount: '1000000000000000000000000000' });
    expect(r2.lines.join('\n')).toMatch(/FAIL quote|FAIL amount/);
  });
});

describe('dry run fallbacks', () => {
  const method = { toHex: () => '0x' };
  const txOf = (signs: string[]) => ({ method, signFake: () => signs.push('fake'), toHex: () => '0xsigned' });
  const tx = (api: Record<string, unknown>) => ({ ...api, tx: { assetConversion: { swapExactTokensForTokens: () => api.__tx, swapTokensForExactTokens: () => api.__tx } } });
  const plan: SwapPlan = { kind: 'exactIn', path: ['Native', { WithId: '777001' }], amountIn: 1n, amountOutMin: 1n, amountOut: 1n, amountInMax: 0n, sendTo: ADDR, keepAlive: true };
  test('DryRunApi when the runtime has it', async () => {
    const api = tx({ __tx: txOf([]), call: { dryRunApi: { dryRunCall: async () => ({ toHuman: () => ({ Ok: { executionResult: { Ok: {} } } }) }) } } });
    expect(await tryDryRun(api, ADDR, plan)).toMatch(/^DryRunApi.dry_run_call: \{"Ok"/);
  });
  test('system_dryRun with a fake signature says what BadProof means; refusal is reported, not thrown', async () => {
    const signs: string[] = [];
    const base = { __tx: txOf(signs), call: {}, genesisHash: '0xg', runtimeVersion: {}, query: { system: { account: async () => ({ nonce: 0 }) } } };
    const ok = tx({ ...base, rpc: { system: { dryRun: async () => ({ toHuman: () => ({ Err: { Invalid: 'BadProof' } }) }) } } });
    expect(await tryDryRun(ok, ADDR, plan)).toMatch(/BadProof.*\(expected: the script has no key/);
    expect(signs).toEqual(['fake']);
    const refused = tx({ ...base, rpc: { system: { dryRun: async () => { throw new Error('Method not found'); } } } });
    expect(await tryDryRun(refused, ADDR, plan)).toMatch(/not allowed by this node \(Method not found\)/);
    const plain = tx({ ...base, rpc: { system: { dryRun: async () => ({ toHuman: () => ({ Ok: { Ok: null } }) }) } } });
    expect(await tryDryRun(plain, ADDR, plan)).toBe('system_dryRun: {"Ok":{"Ok":null}}');
    expect(await tryDryRun(tx({ ...base, rpc: { system: {} } }), ADDR, plan)).toBe('dry run: the node offers neither DryRunApi nor system_dryRun');
  });
});
