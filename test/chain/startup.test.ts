// Exercise the real WsProvider and ApiPromise, including metadata decoding.
// Only the socket is in memory, so this also runs without permission to bind ports.
import { readFileSync } from 'node:fs';
import { afterAll, expect, test, vi } from 'vitest';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { bytesToHex, concatBytes, encodeCompact, hexToBytes } from '../../src/core/encoding/scale.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/metadata-393.json', import.meta.url), 'utf8')) as {
  genesisHash: string; metadata: string; metadataAtVersion: Record<string, string>;
};
const runtime = {
  specName: 'node', implName: 'node', specVersion: 393, implVersion: 1,
  authoringVersion: 1, transactionVersion: 3, stateVersion: 1,
  apis: [['0x37e397fc7c91f5e4', 2], ['0x8a8047a53a8277ec', 1]], // Metadata and AssetConversionApi
};
const methods = ['chain_getBlockHash', 'state_getRuntimeVersion', 'system_chain', 'system_properties',
  'rpc_methods', 'state_call', 'state_getMetadata', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion',
  'chain_getHeader', 'chain_getFinalizedHead', 'system_accountNextIndex', 'author_submitAndWatchExtrinsic', 'author_unwatchExtrinsic',
  'state_subscribeStorage', 'state_unsubscribeStorage'];
const header = {
  parentHash: `0x${'11'.repeat(32)}`, number: '0x64', stateRoot: `0x${'22'.repeat(32)}`,
  extrinsicsRoot: `0x${'33'.repeat(32)}`, digest: { logs: [] },
};
// When set, author_submitAndWatchExtrinsic is received but never answered.
let submitted = () => {};
const sockets: MemorySocket[] = [];
let metadataDelayMs = 0;
let metadataRequested = () => {};
let upgradedMetadata: ((deliver: (value: unknown) => void) => void) | null = null;
const requests: string[] = [];
// A slow link: answers cross it one after another at `rate` bytes a second, as
// on one socket. A metadata answer shorter than `metadataBytes` is padded to it.
let link: { rate: number; metadataBytes: number; freeAt: number } | null = null;
// The node stops answering at the first request for this method or runtime call.
let quietFrom: string | null = null;
let quiet = false;
let firstRequest = () => {};

/** The answer to Metadata_metadata_at_version(16): the recorded metadata as Some(bytes). */
function versionedMetadata(): string {
  const md = hexToBytes(fixture.metadataAtVersion['16']!);
  return bytesToHex(concatBytes(Uint8Array.of(1), encodeCompact(md.length), md));
}

class MemorySocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  constructor() { sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) {
    const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: string[] };
    requests.push(method);
    firstRequest();
    if (quietFrom !== null && (quiet || method === quietFrom || params[0] === quietFrom)) { quiet = true; return; }
    const metadata = method === 'state_getMetadata' || (method === 'state_call' && params[0] === 'Metadata_metadata_at_version');
    const deliver = (response: object) => this.receive(JSON.stringify({ jsonrpc: '2.0', ...response }), metadata);
    let result: unknown;
    switch (method) {
      case 'chain_getBlockHash': result = (params as unknown[])[0] === undefined || (params as unknown[])[0] === 0 ? fixture.genesisHash : `0x${'55'.repeat(32)}`; break;
      case 'state_getRuntimeVersion': result = runtime; break;
      case 'system_chain': result = 'Polkadex Testnet'; break;
      case 'system_properties': result = { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' }; break;
      case 'rpc_methods': result = { methods }; break;
      case 'state_getMetadata':
        if (upgradedMetadata) { upgradedMetadata((value) => deliver({ id, result: value })); return; }
        result = fixture.metadata; break;
      case 'state_call': {
        if (params[0] === 'Metadata_metadata_versions') result = '0x0410000000';
        else if (params[0] === 'Metadata_metadata_at_version') result = versionedMetadata();
        else throw new Error(`Unexpected runtime call ${params[0]}`);
        break;
      }
      case 'state_subscribeRuntimeVersion':
        deliver({ id, result: 'runtime' });
        deliver({ method: 'state_runtimeVersion', params: { subscription: 'runtime', result: runtime } });
        return;
      case 'state_unsubscribeRuntimeVersion': result = true; break;
      case 'chain_getHeader': result = header; break;
      case 'chain_getFinalizedHead': result = `0x${'44'.repeat(32)}`; break;
      case 'system_accountNextIndex': result = 0; break;
      case 'author_submitAndWatchExtrinsic': submitted(); return;
      case 'author_unwatchExtrinsic': result = true; break;
      case 'state_subscribeStorage': {
        const keys = (params[0] ?? []) as unknown as string[];
        deliver({ id, result: `storage${id}` });
        deliver({ method: 'state_storage', params: { subscription: `storage${id}`, result: { block: `0x${'55'.repeat(32)}`, changes: keys.map((k) => [k, null]) } } });
        return;
      }
      case 'state_unsubscribeStorage': result = true; break;
      default: throw new Error(`Unexpected RPC ${method}`);
    }
    if (method === 'state_call' && params[0] === 'Metadata_metadata_at_version' && metadataDelayMs > 0) {
      setTimeout(() => deliver({ id, result }), metadataDelayMs);
      metadataRequested();
    } else deliver({ id, result });
  }
  /** Hands an answer to the provider: at once, or once its bytes have crossed the slow link. */
  receive(data: string, metadata: boolean) {
    if (link === null) { queueMicrotask(() => this.onmessage?.({ data })); return; }
    // JSON allows spaces before the closing brace, so the padded answer stays valid.
    const sized = metadata && data.length < link.metadataBytes ? `${data.slice(0, -1)}${' '.repeat(link.metadataBytes - data.length)}}` : data;
    const now = Date.now();
    link.freeAt = Math.max(now, link.freeAt) + (sized.length * 1000) / link.rate;
    setTimeout(() => this.onmessage?.({ data: sized }), link.freeAt - now);
  }
}

vi.stubGlobal('WebSocket', MemorySocket);
afterAll(() => { vi.unstubAllGlobals(); });

/** Connects under fake time and steps it until the connection settles or limitMs have passed. */
async function connectOverTime(limitMs: number) {
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  vi.useFakeTimers();
  requests.length = 0;
  const asked = new Promise<void>((resolve) => { firstRequest = resolve; });
  const t0 = Date.now();
  const outcome: { client: PolkadexClient | null; error: unknown; ms: number | null } = { client: null, error: null, ms: null };
  void connectPolkadex(TESTNET, browserDeps())
    .then((client) => { outcome.client = client; }, (error: unknown) => { outcome.error = error; })
    .finally(() => { outcome.ms = Date.now() - t0; });
  // The SDK and its WASM load in real time; the clock starts with the first request.
  await asked;
  while (outcome.ms === null && Date.now() - t0 < limitMs) await vi.advanceTimersByTimeAsync(500);
  return outcome;
}

/** The node answers again, at once, and time is real again. */
function resetNode(): void {
  link = null;
  quietFrom = null;
  quiet = false;
  firstRequest = () => {};
  vi.useRealTimers();
}

test('the real connection initializes against the recorded testnet metadata', async () => {
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  const client = await connectPolkadex(TESTNET, browserDeps());
  try {
    expect(client.state()).toBe('connected');
    expect(client.api().genesisHash.toHex()).toBe(TESTNET.genesisHash);
    expect(client.capabilities().specVersion).toBe(393);
    expect(client.capabilities().assetFeeExtension).toBe('ok');
    expect(client.capabilities().swap.ok).toBe(true);
    expect(client.capabilities().signing.ok).toBe(true);
  } finally { await client.close(); }
  expect(sockets.every((socket) => socket.readyState === 3)).toBe(true);
});

test.each([17_000, 40_000])('at %i bytes a second the first load finishes: the metadata crosses the link once and nothing cuts it off (issue #189)', async (rate) => {
  link = { rate, metadataBytes: 0, freeAt: 0 };
  const outcome = await connectOverTime(180_000);
  try {
    expect(outcome.error).toBeNull();
    expect(outcome.client?.state()).toBe('connected');
    expect(outcome.client?.capabilities().swap.ok).toBe(true);
    // Connected as soon as the metadata answer has crossed the link.
    const crossing = (versionedMetadata().length * 1000) / rate;
    expect(outcome.ms).toBeGreaterThan(crossing);
    expect(outcome.ms).toBeLessThan(crossing + 5000);
    expect(requests).not.toContain('state_getMetadata');
  } finally { await outcome.client?.close(); resetNode(); }
});

test('a 1.5 MB metadata answer at 15 KB a second connects after 100 s, and afterwards a request has the library limit of 60 s again (issue #189)', async () => {
  link = { rate: 15_000, metadataBytes: 1_500_000, freeAt: 0 };
  const outcome = await connectOverTime(180_000);
  try {
    expect(outcome.error).toBeNull();
    expect(outcome.client?.state()).toBe('connected');
    expect(outcome.ms).toBeGreaterThan(100_000);
    expect(outcome.ms).toBeLessThan(105_000);
    expect(requests).not.toContain('state_getMetadata');
    // Once connected, a request the node never answers ends at the library's 60 s, not at the startup cap.
    quietFrom = 'chain_getFinalizedHead';
    const api = outcome.client!.api() as unknown as { rpc: { chain: { getFinalizedHead(): Promise<unknown> } } };
    const t0 = Date.now();
    const failed: { ms?: number; message?: string } = {};
    void api.rpc.chain.getFinalizedHead().catch((e: unknown) => { failed.ms = Date.now() - t0; failed.message = String(e); });
    await vi.advanceTimersByTimeAsync(66_000);
    expect(failed.message).toMatch(/No response received from RPC endpoint in 60s/);
    expect(failed.ms).toBeGreaterThan(60_000);
    expect(failed.ms).toBeLessThanOrEqual(65_000);
  } finally { await outcome.client?.close(); resetNode(); }
});

test.each(['chain_getBlockHash', 'Metadata_metadata_versions'])('a node that stops answering at %s is given up 30 s after its last answer, as before', async (from) => {
  quietFrom = from;
  const outcome = await connectOverTime(60_000);
  try {
    expect(outcome.client).toBeNull();
    expect(outcome.error).toMatchObject({ name: 'ConnectError', attempts: [{ result: 'timeout' }] });
    expect(outcome.ms).toBeGreaterThanOrEqual(30_000);
    expect(outcome.ms).toBeLessThan(31_000);
  } finally { resetNode(); }
});

test('a node that stops answering inside the metadata answer is given up at the 3 minute cap, without a second metadata request (issue #189)', async () => {
  quietFrom = 'Metadata_metadata_at_version';
  const outcome = await connectOverTime(200_000);
  try {
    expect(outcome.client).toBeNull();
    expect(outcome.error).toMatchObject({ name: 'ConnectError', attempts: [{ result: 'timeout' }] });
    expect(outcome.ms).toBeGreaterThanOrEqual(180_000);
    expect(outcome.ms).toBeLessThan(181_000);
    expect(requests).not.toContain('state_getMetadata');
  } finally { resetNode(); }
});

test('a fast link connects as quickly as before, with the versioned metadata calls only', async () => {
  link = { rate: 1_000_000, metadataBytes: 0, freeAt: 0 };
  const outcome = await connectOverTime(10_000);
  try {
    expect(outcome.error).toBeNull();
    expect(outcome.client?.state()).toBe('connected');
    expect(outcome.ms).toBeLessThan(2000);
    expect(requests.filter((m) => m === 'state_call')).toHaveLength(2);
    expect(requests).not.toContain('state_getMetadata');
  } finally { await outcome.client?.close(); resetNode(); }
});

test('a working websocket is not discarded when metadata takes longer than eight seconds', async () => {
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  vi.useFakeTimers();
  metadataDelayMs = 9000;
  const requested = new Promise<void>((resolve) => { metadataRequested = resolve; });
  const pending = connectPolkadex(TESTNET, browserDeps());
  const result = pending.then((client) => ({ client, error: null }), (error: unknown) => ({ client: null, error }));
  try {
    await requested;
    await vi.advanceTimersByTimeAsync(9000);
    const outcome = await result;
    expect(outcome.error).toBeNull();
    expect(outcome.client?.state()).toBe('connected');
    await outcome.client?.close();
  } finally {
    metadataDelayMs = 0;
    metadataRequested = () => {};
    vi.useRealTimers();
  }
});

test('a submit that takes longer than ten seconds is not reported as rejected, and a submit that never answers is unknown, not "nothing spent"', async () => {
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  const { submit } = await import('../../src/chain/submit.ts');
  const { replay } = await import('../../src/core/lifecycle/txMachine.ts');
  const { Keyring } = await import('@polkadot/keyring');
  const { cryptoWaitReady } = await import('@polkadot/util-crypto');
  await cryptoWaitReady();
  const pair = new Keyring({ type: 'ed25519', ss58Format: 88 }).addFromUri('//polkapool-submit-test');
  vi.useFakeTimers();
  let sent = false;
  submitted = () => { sent = true; };
  const outcome = await connectPolkadex(TESTNET, browserDeps());
  try {
    const api = outcome.api() as any;
    const signer = {
      signPayload: async (payload: { version: number }) => {
        const signature = api.registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair).signature;
        return { id: 1, signature };
      },
    };
    const tx = api.tx.balances.transferKeepAlive(pair.address, 1);
    const events: Array<{ type: string }> = [];
    const hashes: string[] = [];
    const h = submit(tx, { address: pair.address, signer }, api.registry, { feeAsset: null, mortalityBlocks: 64 }, (e) => events.push(e),
      { onTxHash: (x) => hashes.push(x) });
    // Signing reads the nonce and head first; step time until the submit leaves.
    for (let i = 0; i < 50 && !sent; i++) await vi.advanceTimersByTimeAsync(100);
    expect(sent).toBe(true);
    // Fifteen seconds of silence after the submit: well past the old 10 s cut.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(events.map((e) => e.type)).toEqual(['openWallet']);
    expect(replay(events as never).name).toBe('signing');
    // The library's own timeout (60 s) ends the wait: the transaction was
    // signed and handed to the node, so the result is unknown and is settled
    // by hash; it is never "not accepted, nothing spent".
    await vi.advanceTimersByTimeAsync(55_000);
    await h.done;
    expect(events.map((e) => e.type)).toEqual(['openWallet', 'sendUnknown']);
    expect(replay(events as never)).toEqual({ name: 'unconfirmed', note: 'sendUnknown' });
    expect(hashes).toEqual([tx.hash.toHex()]);
  } finally {
    submitted = () => {};
    await outcome.close();
    vi.useRealTimers();
  }
});


test('real SDK pauses at the version announcement, offers timeout recovery and checks late metadata', async () => {
  const { Metadata, TypeRegistry } = await import('@polkadot/types');
  const registry = new TypeRegistry();
  const json = new Metadata(registry, fixture.metadataAtVersion['16'] as `0x${string}`).toJSON() as any;
  json.metadata.v16.extrinsic.transactionExtensions.find((e: any) => e.identifier === 'CheckNonce').identifier = 'CheckFutureNonce';
  const unsupported = new Metadata(registry, json).toHex();
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  const deps = browserDeps(), schedule = deps.setTimeout;
  const deadlines: Array<() => void> = [];
  deps.setTimeout = (fn, ms) => { if (ms === 30_000) deadlines.push(fn); return schedule(fn, ms); };
  const client = await connectPolkadex(TESTNET, deps);
  const socket = sockets.at(-1)!;
  const notify = (specVersion: number) => socket.onmessage!({ data: JSON.stringify({ jsonrpc: '2.0', method: 'state_runtimeVersion', params: { subscription: 'runtime', result: { ...runtime, specVersion } } }) });
  let answer!: (value: unknown) => void;
  try {
    expect(client.capabilities().signing.ok).toBe(true);
    upgradedMetadata = (deliver) => { answer = deliver; };
    notify(394);
    await vi.waitFor(() => expect(client.capabilities()).toMatchObject({ signing: { ok: false, reason: 'runtime.checking' } }));
    // Only this runtime update: startup's outer deadline is the 3 minute cap, not a 30 s timer (issue #189).
    expect(deadlines).toHaveLength(1);
    deadlines.at(-1)!();
    expect(client.capabilities().signing).toEqual({ ok: false, reason: 'runtime.updateDelayed' });
    expect(client.state()).toBe('connected');
    answer(unsupported);
    await vi.waitFor(() => expect(client.capabilities()).toMatchObject({ specVersion: 394, signing: { ok: false, reason: 'runtime.approvalsUnavailable' } }));
    notify(395);
    await vi.waitFor(() => expect(client.capabilities()).toMatchObject({ signing: { ok: false, reason: 'runtime.checking' } }));
    answer(fixture.metadataAtVersion['16']);
    await vi.waitFor(() => expect(client.capabilities()).toMatchObject({ specVersion: 395, signing: { ok: true } }));
    expect(client.state()).toBe('connected');
  } finally { upgradedMetadata = null; await client.close(); }
});
