// Spike S3 script, offline (FR-S7): argument rules, the secret staying out of
// every line, the fee asset on every call that takes one, and no submission
// without --submit. The live run is the CEO checklist (docs/TESTING-FEE-USDT.md).

import type { SwapPlan } from '../../src/chain/swapTx.ts';
import type { AssetFeeCheck } from '../../src/chain/txExtensions.ts';
import { describe, expect, test, vi } from 'vitest';
import { feeCheck, parseArgs } from '../../scripts/spikes/fee-in-usdt-check.mjs';
import { TESTNET } from '../../src/config/networks.ts';

const SECRET = 'correct horse battery staple dev only words here ok';
const ENV = { FEE_CHECK_SURI: SECRET };
const ASSET = { WithId: '777001' };

describe('arguments', () => {
  test('defaults: 1 PDEX, 0.5%, the testnet endpoint, no submit', () => {
    expect(parseArgs([], ENV)).toEqual({ rpc: 'wss://polkadex-testnet.polkadex.ee', amount: '1', from: 'PDEX', protectionBps: 50, submit: false, suri: SECRET, errors: [] });
    expect(parseArgs(['--usdt', '2', '--protection', '100', '--rpc', 'wss://x', '--submit'], ENV)).toMatchObject({ from: 'USDT', amount: '2', protectionBps: 100, rpc: 'wss://x', submit: true });
  });
  test('refuses what it cannot use, readably, and never echoes the secret', () => {
    expect(parseArgs([], {}).errors).toEqual(['set FEE_CHECK_SURI to the dev account secret (never commit it)']);
    expect(parseArgs([], { FEE_CHECK_SURI: '   ' }).errors).toHaveLength(1);
    expect(parseArgs(['--protection', '900'], ENV).errors[0]).toMatch(/--protection must be 0 to 500/);
    expect(parseArgs(['--nope'], ENV).errors).toEqual(['unknown option --nope']);
    expect(parseArgs(['extra'], ENV).errors).toEqual(['unexpected argument extra']);
    expect(parseArgs(['--pdex'], ENV).errors).toEqual(['--pdex needs a value']);
    for (const argv of [[], ['--nope'], ['--pdex']]) expect(JSON.stringify(parseArgs(argv, {}).errors)).not.toContain(SECRET);
  });
  test('the flag stays off and the fee asset is the configured tUSDT', () => {
    expect(TESTNET.features.feeInUsdt.enabled).toBe(false);
    expect(TESTNET.assets.USDT!.kind).toEqual(ASSET);
  });
});

function fakeChain(over: { paymentInfo?: () => Promise<unknown>; dryRun?: () => Promise<unknown>; signAsync?: () => Promise<unknown>; check?: AssetFeeCheck } = {}) {
  const sent = vi.fn(async () => ({ toHex: () => '0xsent' }));
  const signed = { toHex: () => '0xsigned', send: sent };
  const calls = { paymentInfo: [] as unknown[], signAsync: [] as unknown[], dryRun: [] as unknown[] };
  const tx = {
    method: { toHex: () => '0xcall' },
    paymentInfo: async (_a: string, o: unknown) => { calls.paymentInfo.push(o); return over.paymentInfo ? over.paymentInfo() : { partialFee: { toString: () => '777' } }; },
    signAsync: async (_p: unknown, o: unknown) => { calls.signAsync.push(o); return over.signAsync ? over.signAsync() : signed; },
  };
  const api = {
    tx: { assetConversion: { swapExactTokensForTokens: () => tx, swapTokensForExactTokens: () => tx } },
    registry: {},
    rpc: { system: { dryRun: async (hex: string) => { calls.dryRun.push(hex); return over.dryRun ? over.dryRun() : { toHuman: () => ({ Ok: { Ok: [] } }) }; } } },
  };
  const fine: AssetFeeCheck = { ok: true, status: 'ok', expected: 'x', actual: 'x', message: 'extension matches' };
  const deps = { check: () => over.check ?? fine };
  return { api, calls, sent, deps };
}
const PLAN: SwapPlan = { kind: 'exactIn', path: [TESTNET.assets.PDEX.kind, ASSET], amountIn: 1n, amountOutMin: 1n, amountOut: 1n, amountInMax: 0n, sendTo: 'es-a', keepAlive: true };
const run = (c: ReturnType<typeof fakeChain>, submit = false) => feeCheck({ api: c.api, pair: { address: 'es-a' }, address: 'es-a', plan: PLAN, assetId: ASSET, submit }, c.deps);

describe('the checks', () => {
  test('without --submit: every step runs with WithId(777001), the signed swap is dry-run, nothing is sent', async () => {
    const c = fakeChain();
    const r = await run(c);
    expect(r.ok).toBe(true);
    expect(r.steps.map((s: { name: string; ok: boolean }) => [s.name, s.ok])).toEqual([['extension', true], ['paymentInfo in PDEX', true], ['paymentInfo in tUSDT', true], ['sign with the fee asset', true], ['dry run', true], ['submit', true]]);
    expect(c.calls.paymentInfo).toEqual([undefined, { assetId: ASSET }]);
    expect(c.calls.signAsync).toEqual([{ assetId: ASSET, nonce: -1 }]);
    expect(c.calls.dryRun).toEqual(['0xsigned']);
    expect(c.sent).not.toHaveBeenCalled();
    expect(r.lines.join('\n')).toMatch(/submit: not sent \(add --submit to send it\)/);
    expect(r.lines.join('\n')).toMatch(/fee in tUSDT: 777/);
  });
  test('with --submit the signed swap is sent once and its hash printed', async () => {
    const c = fakeChain();
    const r = await run(c, true);
    expect(c.sent).toHaveBeenCalledTimes(1);
    expect(r.lines.join('\n')).toMatch(/submit: sent, hash 0xsent/);
  });
  test('a dry run that reports the fee asset as rejected fails the run but still prints the rest', async () => {
    const c = fakeChain({ dryRun: async () => ({ toHuman: () => ({ Err: { Invalid: 'Payment' } }) }) });
    const r = await run(c, true);
    expect(r.ok).toBe(false);
    expect(r.lines.join('\n')).toMatch(/dry run: FAIL .*Payment/);
    expect(c.sent).not.toHaveBeenCalled(); // never submit what the dry run refused
    expect(r.lines.join('\n')).toMatch(/submit: skipped because an earlier step failed/);
  });
  test.each([
    ['extension mismatch', { check: { ok: false, status: 'mismatch', expected: 'a', actual: 'b', message: 'asset id type differs' } }, /extension: FAIL .*asset id type differs/],
    ['paymentInfo error', { paymentInfo: async () => { throw new Error('rpc down'); } }, /paymentInfo in PDEX: FAIL rpc down/],
    ['signer refuses', { signAsync: async () => { throw new Error('bad payload'); } }, /sign with the fee asset: FAIL bad payload/],
    ['dry run throws', { dryRun: async () => { throw new Error('node refuses dryRun'); } }, /dry run: FAIL node refuses dryRun/],
    ['dry run is not allowed', { dryRun: async () => { throw new Error('RPC call is unsafe to be called externally'); } }, /dry run: FAIL RPC call is unsafe/],
  ])('%s is reported and fails the run', async (_n, over, re) => {
    const c = fakeChain(over as never);
    const r = await run(c);
    expect(r.ok).toBe(false);
    expect(r.lines.join('\n')).toMatch(re);
  });
  test('a send that throws is reported as a failed step instead of escaping', async () => {
    const c = fakeChain(); c.sent.mockRejectedValueOnce(new Error('node dropped the swap'));
    const r = await run(c, true);
    expect(r.ok).toBe(false);
    expect(r.lines.join('\n')).toMatch(/submit: FAIL node dropped the swap/);
    expect(r.steps.at(-1)).toEqual({ name: 'submit', ok: false });
  });
  test('a non-Error rejection is still printed', async () => {
    const c = fakeChain({ paymentInfo: async () => { throw 'plain string'; } });
    expect((await run(c)).lines.join('\n')).toMatch(/FAIL plain string/);
  });
  test('the secret is never in the output', async () => {
    const r = await run(fakeChain());
    expect(r.lines.join('\n')).not.toContain(SECRET);
  });
});
