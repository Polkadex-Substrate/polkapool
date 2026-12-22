// The read-only network smoke (scripts/spikes/mainnet-smoke.mjs, test gap 6) end to end, offline:
// the script runs as a maintainer runs it, against the e2e fake node served on a local websocket,
// so every check it makes through the app's own session is proved before it meets the mainnet.
// The fake node records every call: none may submit anything.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import { defaultSeed, FakeNode, FEE } from '../../e2e/support/fakeNode.ts';
import { TESTNET } from '../../src/config/networks.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
const out = mkdtempSync(join(tmpdir(), 'polkapool-smoke-'));
let node: FakeNode, server: WebSocketServer, url = '';

beforeAll(async () => {
  node = new FakeNode(FIX, { seed: defaultSeed(`0x${'01'.repeat(32)}`), blockTimeMs: 0 });
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => server.on('listening', () => r()));
  url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  server.on('connection', (ws) => { const served = node.connect((m) => ws.send(m)); ws.on('message', (data) => served.message(String(data))); });
});
afterAll(() => { server.close(); node.stop(); rmSync(out, { recursive: true, force: true }); });

function smoke(args: string[], cwd = REPO): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', 'scripts/spikes/mainnet-smoke.mjs', ...args], { cwd });
    let text = '';
    p.stdout.on('data', (d) => { text += String(d); });
    p.stderr.on('data', (d) => { text += String(d); });
    p.on('close', (code) => resolve({ code: code ?? -1, out: text }));
  });
}

test('self check is clean, the runtime quote equals the local formula both ways and for exact out, the fee estimate reads, the built call decodes to the reviewed arguments, every extension is signable, each cross-check endpoint agrees at a shared final block', async () => {
  const r = await smoke(['--network', 'polkadex-testnet', '--rpc', url, '--cross-check', url]);
  expect(r.code, r.out).toBe(0);
  for (const ok of [
    `genesis: config ${TESTNET.genesisHash}, chain ${TESTNET.genesisHash}`, 'runtime 394, the config needs at least 393',
    'transaction extensions: CheckNonZeroSender, CheckSpecVersion, CheckTxVersion, CheckGenesis, CheckMortality, CheckNonce, CheckWeight, ChargeAssetTxPayment, CheckMetadataHash, WeightReclaim',
    'pool maths constants', 'start-up self-check', `fee estimate for the swap: ${FEE}`, 'the built call decodes to the reviewed arguments: assetConversion.swapExactTokensForTokens',
    'cross-check at a shared final block: match, 1 of 1 endpoint(s) agree',
  ]) expect(r.out).toContain(`ok      ${ok}`);
  for (const what of ['exact in, PDEX to USDT', 'exact in, USDT to PDEX', 'exact out, PDEX for USDT']) expect(r.out).toMatch(new RegExp(`^ok {6}runtime quote, ${what}: \\d+ in, \\d+ out, the local formula agrees$`, 'm'));
  expect(r.out).not.toMatch(/^(FAILED|NOT SET)/m);
  expect(r.out).toMatch(/^READY$/m);
  expect(node.calls.filter((c) => c.startsWith('author_'))).toEqual([]);
});

test.each([123456789123n, -123456789123n])('single-source smoke checks the configured cap without printing it (%s)', async (cap) => {
  // Exercise the actual CLI with a synthetic limit in a throwaway copy. No runtime override.
  const root = mkdtempSync(join(out, 'cap-'));
  for (const path of ['src', 'scripts/spikes', 'package.json']) cpSync(join(REPO, path), join(root, path), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'), 'junction');
  const limits = join(root, 'src/config/limits.ts');
  const original = readFileSync(limits, 'utf8');
  expect(original).toContain('singleSourceSwapCapUsdt: null');
  writeFileSync(limits, original.replace('singleSourceSwapCapUsdt: null', `singleSourceSwapCapUsdt: ${cap}n`));
  const r = await smoke(['--network', 'polkadex-testnet', '--rpc', url], root);
  expect(r.out).not.toContain('123456789123');
  if (cap > 0n) {
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ok      no cross-check endpoint, single-source swap cap applies');
  } else {
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAILED  config limits.singleSourceSwapCapUsdt');
    expect(r.out).toContain('NOT SET the session checks');
    expect(r.out).not.toContain('start-up self-check');
    expect(r.out).toMatch(/^NOT READY$/m);
  }
});

test('with the mainnet config as it is: NOT READY, each null named, what the chain says shown, no session check run', async () => {
  const r = await smoke(['--network', 'polkadex', '--rpc', url]);
  expect(r.code).toBe(1);
  // The mainnet genesis is pinned (mainnet Worker setup, 2026-12-16), so against this fake node, which serves the
  // testnet genesis, the genesis check fails rather than reporting a null.
  expect(r.out).toContain(`FAILED  genesis: config 0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c, chain ${FIX.genesisHash}`);
  expect(r.out).not.toContain('NOT SET genesis');
  expect(r.out).toContain('NOT SET minimum spec: the config is null, the chain runs 394');
  for (const m of ['assets.USDT', 'pool.lpTokenId', 'status.publicKeys', 'rpc.crossCheck or limits.singleSourceSwapCapUsdt']) expect(r.out).toContain(`NOT SET config ${m} is null`);
  expect(r.out).toContain('NOT SET the session checks (self-check, quotes, fee, call, cross-check) wait for the values above');
  expect(r.out).toMatch(/^NOT READY$/m);
});

test('a temporary cross-check probe cannot fill a missing mainnet price-source setting', async () => {
  const r = await smoke(['--network', 'polkadex', '--rpc', url, '--cross-check', url]);
  expect(r.code).toBe(1);
  expect(r.out).toContain('NOT SET config rpc.crossCheck or limits.singleSourceSwapCapUsdt is null');
});

test('--write saves the capture the mainnet fixture tests read, with the v14, v15 and v16 metadata', async () => {
  const r = await smoke(['--network', 'polkadex-testnet', '--rpc', url, '--write', '--out', out]);
  expect(r.code, r.out).toBe(0);
  const written = JSON.parse(readFileSync(join(out, 'metadata-testnet-394.json'), 'utf8')) as Record<string, unknown> & { metadataAtVersion: Record<string, string> };
  expect(written).toMatchObject({ network: 'testnet', specVersion: 394, genesisHash: FIX.genesisHash, metadata: FIX.metadata, metadataVersions: [14, 15, 16] });
  expect(written.metadataAtVersion['16']).toBe(FIX.metadataAtVersion['16']);
  // The chain facts the config tests pin against: the fake node holds tUSDT 777001 and the PDEX and tUSDT pool.
  expect(written.assets).toEqual([{ id: '777001', symbol: 'tUSDT', decimals: 6, minBalance: '1', isSufficient: true, status: 'Live' }]);
  expect(written.pools).toEqual([{ pair: ['Native', '777001'], lpToken: '256008' }]);
});

test('a chain that is not the configured network fails on the genesis and is NOT READY', async () => {
  const other = new FakeNode({ ...FIX, genesisHash: `0x${'99'.repeat(32)}` }, { seed: defaultSeed(`0x${'01'.repeat(32)}`) });
  const wrong = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((res) => wrong.on('listening', () => res()));
  wrong.on('connection', (ws) => { const s = other.connect((m) => ws.send(m)); ws.on('message', (d) => s.message(String(d))); });
  try {
    const bad = await smoke(['--network', 'polkadex-testnet', '--rpc', `ws://127.0.0.1:${(wrong.address() as { port: number }).port}`]);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain(`FAILED  genesis: config ${TESTNET.genesisHash}, chain 0x${'99'.repeat(32)}`);
    expect(bad.out).toMatch(/^NOT READY$/m);
  } finally { wrong.close(); other.stop(); }
});
