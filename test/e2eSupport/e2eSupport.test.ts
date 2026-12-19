// The Playwright suite (e2e/) cannot run without a Chromium, so everything it
// stands on is proved here, in the normal test run: the fake chain brings the
// REAL connection code up (and is refused for a wrong genesis), every status
// scenario is accepted or refused by the app's own verifier for the intended
// reason, the test-key variant build is production-shaped and leaves the
// repository's key slots empty, and `vite preview` serves it.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETWORKS, TESTNET } from '../../src/config/networks.ts';
import { STATUS_MESSAGE_KEYS } from '../../src/copy/en.ts';
import { validateNetwork } from '../../src/config/validate.ts';
import { mayStart, verifyStatus, type StatusFile } from '../../src/core/status/statusFile.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { createRpcHandler, loadFixture, WRONG_GENESIS } from '../../e2e/support/fakeChain.ts';
import { fixtureSeq, statusResponse, type StatusScenario } from '../../e2e/support/status.ts';
import { buildVariant, patchStatusKeys, type Variant } from '../../e2e/support/buildVariant.ts';
import { startPreview } from '../../e2e/support/preview.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
let mode: { wrongGenesis: boolean } = { wrongGenesis: false };
const sockets: MemorySocket[] = [];

class MemorySocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  constructor() { sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) {
    for (const out of createRpcHandler(FIX, mode)(body)) queueMicrotask(() => this.onmessage?.({ data: out }));
  }
}

describe('the fake chain, driven by the real connection code', () => {
  beforeAll(() => { vi.stubGlobal('WebSocket', MemorySocket); });
  afterAll(() => { vi.unstubAllGlobals(); });

  test('brings the real client up on spec 394 with swaps and bridge storage, without inventing a usable route', async () => {
    mode = { wrongGenesis: false };
    const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
    const client = await connectPolkadex(TESTNET, browserDeps());
    try {
      expect(client.state()).toBe('connected');
      expect(client.api().genesisHash.toHex()).toBe(TESTNET.genesisHash);
      expect(client.capabilities().specVersion).toBe(394);
      expect(client.capabilities().swap.ok).toBe(true);
      const { createBridgeChain } = await import('../../src/bridge/polkadex.ts');
      const bridge = createBridgeChain(client);
      expect(bridge.ready()).toBe(true);
      await expect(bridge.route('USDT')).rejects.toThrow();
    } finally { await client.close(); }
  });

  test('answers another chain genesis hash for the wrong-genesis drill, which the client refuses', async () => {
    mode = { wrongGenesis: true };
    const { connectOnce, browserDeps, ConnectError } = await import('../../src/chain/client.ts');
    const err = await connectOnce(TESTNET, browserDeps(), [TESTNET.rpc.endpoints[0]!]).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectError);
    expect((err as InstanceType<typeof ConnectError>).attempts.map((a) => [a.result, a.detail])).toEqual([['wrong-network', WRONG_GENESIS]]);
    mode = { wrongGenesis: false };
  });

  test('state_queryStorageAt answers one change set holding every asked key, from the same storage the subscription serves', () => {
    const h = createRpcHandler(FIX);
    const at = `0x${'66'.repeat(32)}`;
    const keys = ['0xab', '0xcd'];
    const [out, ...rest] = h(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'state_queryStorageAt', params: [keys, at] }));
    expect(rest).toEqual([]);
    expect(JSON.parse(out!)).toEqual({ jsonrpc: '2.0', id: 11, result: [{ block: at, changes: [['0xab', null], ['0xcd', null]] }] });
    const [head] = h(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'state_queryStorageAt', params: [keys] }));
    expect(JSON.parse(head!).result).toEqual([{ block: `0x${'55'.repeat(32)}`, changes: [['0xab', null], ['0xcd', null]] }]);
    const [none] = h(JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'state_queryStorageAt', params: [] }));
    expect(JSON.parse(none!).result).toEqual([{ block: `0x${'55'.repeat(32)}`, changes: [] }]);
    const [list] = h(JSON.stringify({ jsonrpc: '2.0', id: 14, method: 'rpc_methods', params: [] }));
    expect(JSON.parse(list!).result.methods).toContain('state_queryStorageAt');
  });

  test('a plain storage read through the real client (which batches into state_queryStorageAt) succeeds with no RPC error', async () => {
    mode = { wrongGenesis: false };
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(' ')); });
    const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
    const client = await connectPolkadex(TESTNET, browserDeps());
    try {
      const api = client.api() as unknown as { query: { system: { number: () => Promise<{ toNumber: () => number }> } } };
      const n = await api.query.system.number();
      expect(n.toNumber()).toBe(0);
      expect(errors.filter((e) => e.includes('RPC-CORE'))).toEqual([]);
    } finally { await client.close(); spy.mockRestore(); }
  });

  test('every method it does not serve is a JSON-RPC error, never silence', () => {
    const h = createRpcHandler(FIX);
    for (const method of ['state_getStorage', 'chain_getBlock']) {
      const [out] = h(JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: [] }));
      expect(JSON.parse(out!)).toMatchObject({ id: 7, error: { code: -32601 } });
    }
    const [call] = h(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'state_call', params: ['AssetConversionApi_quote', '0x'] }));
    expect(JSON.parse(call!)).toMatchObject({ id: 8, error: { code: -32000 } });
    const [sub, note] = h(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'state_subscribeStorage', params: [['0xab']] }));
    expect(JSON.parse(sub!).result).toBe('storage9');
    expect(JSON.parse(note!).params.result.changes).toEqual([['0xab', null]]);
    expect(JSON.parse(h(JSON.stringify({ id: 1, method: 'chain_getBlockHash', params: [5] }))[0]!).result).toMatch(/^0x5555/);
    expect(JSON.parse(h(JSON.stringify({ id: 1, method: 'chain_getBlockHash' }))[0]!).result).toBe(FIX.genesisHash);
    for (const m of ['state_unsubscribeRuntimeVersion', 'state_unsubscribeStorage', 'author_unwatchExtrinsic']) {
      expect(JSON.parse(h(JSON.stringify({ id: 2, method: m, params: [] }))[0]!).result).toBe(true);
    }
    expect(JSON.parse(h(JSON.stringify({ id: 3, method: 'system_accountNextIndex', params: [] }))[0]!).result).toBe(0);
    expect(JSON.parse(h(JSON.stringify({ id: 3, method: 'chain_getFinalizedHead', params: [] }))[0]!).result).toMatch(/^0x4444/);
    expect(JSON.parse(h(JSON.stringify({ id: 3, method: 'chain_getHeader', params: [] }))[0]!).result.number).toBe('0x64');
  });
});

describe('status scenarios are accepted or refused by the app verifier for the intended reason', () => {
  const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
  const keys = pairs.map((p) => p.publicKey);
  const pems = pairs.map((p) => p.pem);
  const nowS = Math.floor(Date.now() / 1000);
  async function check(scenario: StatusScenario) {
    const res = statusResponse(scenario, pems, 'polkadex-testnet', nowS);
    if (res.kind !== 'file') return res;
    const verify = await statusVerifier();
    const file = JSON.parse(res.text) as StatusFile;
    return { res, result: verifyStatus(file, { keys, threshold: 2, network: 'polkadex-testnet', nowS, lastSeq: -1, minSeq: TESTNET.status.minSeq, verify, knownMessageKeys: STATUS_MESSAGE_KEYS }) };
  }
  // DECISIONS 264, review M1: the fixtures sign max(1, minSeq), so the e2e suite keeps passing when a release raises it.
  test('every signed fixture carries sequence max(1, minSeq) of its network, so the build accepts it at that minSeq', () => {
    for (const network of ['polkadex-testnet', 'polkadex'] as const) {
      expect(fixtureSeq(network)).toBe(Math.max(1, NETWORKS[network].status.minSeq));
      for (const scenario of ['valid', 'swapsClosed', 'halt', 'legacyExpired'] as const) {
        const res = statusResponse(scenario, pems, network, nowS);
        if (res.kind !== 'file') throw new Error('expected signed fixture');
        expect(JSON.parse((JSON.parse(res.text) as StatusFile).body).seq, `${network} ${scenario}`).toBe(fixtureSeq(network));
      }
    }
  });
  test('swapsClosed blocks both guided routes but keeps direct moves open', async () => {
    const status = await check('swapsClosed');
    if (!('result' in status) || !status.result.ok) throw new Error('expected a verified status');
    const verified = { kind: 'verified', body: status.result.body } as const;
    expect(verified.body.mode).toBe('maintenance');
    for (const feature of ['swap', 'routeBuy', 'routeSell'] as const) expect(mayStart(feature, verified)).toBe(false);
    for (const feature of ['moveIn', 'moveOut', 'poolAdd'] as const) expect(mayStart(feature, verified)).toBe(true);
  });
  test('valid is accepted, normal, and opens swaps; halt is accepted and opens nothing', async () => {
    const v = await check('valid');
    expect(v).toMatchObject({ result: { ok: true, body: { mode: 'normal', seq: fixtureSeq('polkadex-testnet') } } });
    const ok = (v as { result: { ok: true; body: import('../../src/core/status/statusFile.ts').StatusBody } }).result;
    expect(mayStart('swap', { kind: 'verified', body: ok.body })).toBe(true);
    const h = await check('halt');
    expect(h).toMatchObject({ result: { ok: true, body: { mode: 'halt' } } });
    const hb = (h as { result: { ok: true; body: import('../../src/core/status/statusFile.ts').StatusBody } }).result;
    expect(mayStart('swap', { kind: 'verified', body: hb.body })).toBe(false);
  });
  test.each([
    ['badSignature', 'sig'], ['oneSignature', 'sig'], ['wrongNetwork', 'network'],
  ] as const)('%s is refused as %s', async (scenario, reason) => {
    expect(await check(scenario)).toMatchObject({ result: { ok: false, reason } });
  });
  test('unknown message is correctly signed but refused by the copy-key allowlist', async () => {
    const res = statusResponse('unknownMessage', pems, 'polkadex-testnet', nowS);
    if (res.kind !== 'file') throw new Error('expected signed fixture');
    const file = JSON.parse(res.text) as StatusFile;
    const params = { keys, threshold: 2, network: 'polkadex-testnet' as const, nowS, lastSeq: -1, verify: await statusVerifier() };
    expect(verifyStatus(file, { ...params, knownMessageKeys: new Set(['status.message.e2eUnknown']) })).toMatchObject({ ok: true, body: { messageKey: 'status.message.e2eUnknown' } });
    expect(verifyStatus(file, { ...params, knownMessageKeys: STATUS_MESSAGE_KEYS })).toEqual({ ok: false, reason: 'schema' });
  });
  // DECISIONS 262: the files signed before the change carry expiresAt. Past that time the app still accepts one.
  test('legacyExpired carries an expiresAt that has passed, and the app accepts it and opens every operation', async () => {
    const v = await check('legacyExpired');
    if (!('result' in v) || v.res.kind !== 'file') throw new Error('expected signed fixture');
    expect(JSON.parse((JSON.parse(v.res.text) as StatusFile).body).expiresAt).toBeLessThan(nowS);
    if (!v.result.ok) throw new Error(`refused: ${v.result.reason}`);
    for (const feature of ['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell'] as const) expect(mayStart(feature, { kind: 'verified', body: v.result.body })).toBe(true);
  });
  // CEO decision 2026-11-26 (DECISIONS 262): the fixture has no expiry, and a year later it still opens everything.
  test('the valid fixture stays identical and has no expiry: a year later it still opens every operation', async () => {
    const res = statusResponse('valid', pems, 'polkadex-testnet', nowS);
    if (res.kind !== 'file') throw new Error('expected signed fixture');
    expect(statusResponse('valid', pems, 'polkadex-testnet', nowS)).toEqual(res);
    const file = JSON.parse(res.text) as StatusFile;
    expect(JSON.parse(file.body)).not.toHaveProperty('expiresAt');
    const later = verifyStatus(file, { keys, threshold: 2, network: 'polkadex-testnet' as const, nowS: nowS + 365 * 86_400, lastSeq: -1, verify: await statusVerifier(), knownMessageKeys: STATUS_MESSAGE_KEYS });
    if (!later.ok) throw new Error('expected valid fixture');
    for (const feature of ['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell'] as const) expect(mayStart(feature, { kind: 'verified', body: later.body })).toBe(true);
  });
  test('missing and unreachable are not files at all; only the first two keys sign a normal file', async () => {
    expect(statusResponse('missing', pems, 'polkadex-testnet', nowS)).toEqual({ kind: 'http', status: 404 });
    expect(statusResponse('unreachable', pems, 'polkadex-testnet', nowS)).toEqual({ kind: 'abort' });
    const f = JSON.parse((statusResponse('valid', pems, 'polkadex-testnet', nowS) as { text: string }).text) as StatusFile;
    expect(f.sigs.map((s) => s.key).sort()).toEqual([keys[0], keys[1]].sort());
    expect(JSON.parse((statusResponse('oneSignature', pems, 'polkadex-testnet', nowS) as { text: string }).text).sigs).toHaveLength(1);
  });
  test('a key that cannot be read is reported, not swallowed', () => {
    expect(() => statusResponse('valid', ['not a key', 'x', 'y'], 'polkadex-testnet', nowS)).toThrow(/test key unreadable/);
  });
});

describe('patchStatusKeys', () => {
  const SRC = readFileSync(join(REPO, 'src/config/statusKeys.ts'), 'utf8');
  const K = ['0x' + '11'.repeat(32), '0x' + '22'.repeat(32), '0x' + '33'.repeat(32)];
  test('fills only the testnet slots, leaving mainnet empty', () => {
    const out = patchStatusKeys(SRC, K);
    expect(out).toContain(`'polkadex-testnet': Object.freeze(['${K[0]}', '${K[1]}', '${K[2]}'] as const),`);
    expect(out).toContain("polkadex: Object.freeze(['', '', ''] as const),");
  });
  test('refuses when the slot line is gone, doubled, or the key count is wrong (so a source change cannot pass silently)', () => {
    expect(() => patchStatusKeys('nothing here', K)).toThrow(/exactly one polkadex-testnet slot line/);
    const line = "'polkadex-testnet': Object.freeze(['', '', ''] as const),";
    expect(() => patchStatusKeys(`${line}\n${line}`, K)).toThrow(/exactly one/);
    expect(() => patchStatusKeys(SRC, K.slice(0, 2))).toThrow(/three status keys/);
  });
  test('patching populated slots changes only the test copy and preserves the source', () => {
    const populated = SRC.replace(/'polkadex-testnet': Object.freeze\(\[[^\]]*\] as const\),/, `'polkadex-testnet': Object.freeze(['${K[0]}', '${K[1]}', '${K[2]}'] as const),`);
    const different = K.map((key) => key.replace(/1/g, '4'));
    expect(patchStatusKeys(populated, different)).toContain(different[0]);
    expect(readFileSync(join(REPO, 'src/config/statusKeys.ts'), 'utf8')).toBe(SRC);
  });
});

describe('the production-shaped e2e variant', () => {
  const work = mkdtempSync(join(tmpdir(), 'polkapool-e2e-test-'));
  let variant: Variant;
  const before = readFileSync(join(REPO, 'src/config/statusKeys.ts'), 'utf8');
  beforeAll(() => { variant = buildVariant(REPO, work, 'e2etestcommit'); }, 120_000);
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  test('is a real release-shaped build: index.html, headers, manifest and SBOM, commit and network recorded', () => {
    for (const f of ['index.html', '_headers', 'release-manifest.json', 'sbom.cdx.json', 'version.json']) expect(statSync(join(variant.distDir, f)).isFile(), f).toBe(true);
    expect(JSON.parse(readFileSync(join(variant.distDir, 'version.json'), 'utf8'))).toMatchObject({ commit: 'e2etestcommit', network: 'polkadex-testnet' });
    expect(readFileSync(join(variant.distDir, 'index.html'), 'utf8')).toMatch(/<meta http-equiv="Content-Security-Policy"/);
  });
  test('ships the three throwaway public keys and no private key material', () => {
    const assets = readdirSync(join(variant.distDir, 'assets')).filter((f) => f.endsWith('.js'));
    const all = assets.map((f) => readFileSync(join(variant.distDir, 'assets', f), 'utf8')).join('\n');
    for (const k of variant.publicKeys) expect(all).toContain(k);
    expect(all).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY|POLKAPOOL_TEST_SIGNER/);
    expect(new Set(variant.publicKeys).size).toBe(3);
  });
  test('the keys make a valid configuration (the app is not blocked), and the repository was not touched', () => {
    const net = { ...TESTNET, status: { ...TESTNET.status, publicKeys: variant.publicKeys as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };
    expect(validateNetwork(net)).toEqual({ ok: true, problems: [] });
    expect(readFileSync(join(REPO, 'src/config/statusKeys.ts'), 'utf8')).toBe(before);
  });
  test('vite preview serves it, and stops cleanly', async () => {
    const preview = await startPreview(REPO, variant.root, variant.distDir, 4311);
    try {
      const r = await fetch(preview.url);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain('<div id="root">');
      expect((await fetch(`${preview.url}version.json`)).status).toBe(200);
    } finally { await preview.stop(); }
    await expect(fetch(preview.url)).rejects.toThrow();
  }, 60_000);
  test('a port already in use is reported by name, not served by the wrong process', async () => {
    const first = await startPreview(REPO, variant.root, variant.distDir, 4312);
    try {
      await expect(startPreview(REPO, variant.root, variant.distDir, 4312)).rejects.toThrow(/port 4312 is already in use/);
    } finally { await first.stop(); }
  }, 60_000);
  test('a failing build step reports the tool output', () => {
    expect(() => buildVariant(join(tmpdir(), 'no-such-repo'), join(work, 'x'), 'c')).toThrow();
  });
});

describe('how the suite is wired', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { scripts: Record<string, string>; devDependencies: Record<string, string> };
  test('a separate script runs it, `check` does not, Playwright and axe are pinned exactly', () => {
    expect(pkg.scripts['test:e2e']).toBe('playwright test');
    expect(pkg.scripts.check).not.toMatch(/e2e|playwright/);
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.devDependencies['@playwright/test']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devDependencies['@axe-core/playwright']).toMatch(/^\d+\.\d+\.\d+$/);
  });
  test('vitest cannot pick up e2e specs and coverage does not measure them', () => {
    const cfg = readFileSync(join(REPO, 'vitest.config.ts'), 'utf8');
    expect(cfg).toMatch(/include: \['test\/\*\*\/\*\.test\.ts'/);
    expect(cfg).not.toMatch(/e2e/);
    expect(cfg).toMatch(/coverage: \{[^}]*include: \['src\/\*\*\/\*\.ts'/s);
  });
  test('the browser tests are type-checked with the rest, and none is focused or skipped', () => {
    expect(JSON.parse(readFileSync(join(REPO, 'tsconfig.json'), 'utf8')).include).toEqual(expect.arrayContaining(['e2e/**/*.ts', 'playwright.config.ts']));
    // The one allowed exception is the designer's screenshot run, which skips itself unless explicitly enabled.
    const onRequest = ['sprint4-screens.spec.ts', 'sprint5-screens.spec.ts'];
    for (const f of readdirSync(join(REPO, 'e2e')).filter((x) => x.endsWith('.spec.ts') && !onRequest.includes(x))) {
      expect(readFileSync(join(REPO, 'e2e', f), 'utf8'), f).not.toMatch(/\.only\(|\.skip\(|test\.fixme|test\.fail\(/);
    }
    for (const [file, variable] of [['sprint4-screens.spec.ts', 'SPRINT4_SCREENS'], ['sprint5-screens.spec.ts', 'SPRINT5_SCREENS']] as const) {
      const screens = readFileSync(join(REPO, 'e2e', file), 'utf8');
      expect(screens).toContain(`const ENABLED = process.env.${variable} === '1';`);
      expect(screens).toContain('process.env.SCREENS_DIR'); expect(screens).not.toMatch(/\.only\(/);
    }
  });
  test('CI supplies a preinstalled browser and runs the suite as its own job', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toMatch(/^  e2e:/m);
    expect(ci).toMatch(/image: mcr\.microsoft\.com\/playwright:v[\d.]+-noble@sha256:[a-f0-9]{64}/);
    expect(ci).toMatch(/npm run test:e2e/);
  });
});

describe('fakeChain.ts header (M9 review L9)', () => {
  test('does not claim the fake only knows start-up methods', () => {
    const head = readFileSync(join(REPO, 'e2e/support/fakeChain.ts'), 'utf8').split('\n').slice(0, 8).join('\n');
    expect(head).not.toMatch(/only knows what the app's connection start-up needs/);
    expect(head).toMatch(/storage/i);
  });
});
