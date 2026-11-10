// Exercise the real WsProvider and ApiPromise, including metadata decoding.
// Only the socket is in memory, so this also runs without permission to bind ports.
import { readFileSync } from 'node:fs';
import { afterAll, expect, test, vi } from 'vitest';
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
let stallVersionedMetadata = false;
let upgradedMetadata: ((deliver: (value: unknown) => void) => void) | null = null;
const requests: string[] = [];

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
    const deliver = (response: object) => queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ jsonrpc: '2.0', ...response }) }));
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
        else if (params[0] === 'Metadata_metadata_at_version') {
          if (stallVersionedMetadata) { metadataRequested(); return; }
          const md = hexToBytes(fixture.metadataAtVersion['16']!);
          result = bytesToHex(concatBytes(Uint8Array.of(1), encodeCompact(md.length), md));
        } else throw new Error(`Unexpected runtime call ${params[0]}`);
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
}

vi.stubGlobal('WebSocket', MemorySocket);
afterAll(() => { vi.unstubAllGlobals(); });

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

test('a stalled versioned metadata call falls back before the connection is closed', async () => {
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  vi.useFakeTimers();
  stallVersionedMetadata = true;
  requests.length = 0;
  const requested = new Promise<void>((resolve) => { metadataRequested = resolve; });
  const result = connectPolkadex(TESTNET, browserDeps())
    .then((client) => ({ client, error: null }), (error: unknown) => ({ client: null, error }));
  try {
    await requested;
    // WsProvider sweeps request timeouts at five-second intervals.
    await vi.advanceTimersByTimeAsync(15_000);
    const outcome = await result;
    expect(outcome.error).toBeNull();
    expect(outcome.client?.state()).toBe('connected');
    expect(outcome.client?.capabilities().swap.ok).toBe(true);
    expect(outcome.client?.capabilities().assetFeeExtension).toBe('ok');
    expect(requests).toContain('state_getMetadata');
    await outcome.client?.close();
  } finally {
    stallVersionedMetadata = false;
    metadataRequested = () => {};
    vi.useRealTimers();
  }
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
    expect(deadlines).toHaveLength(2); // startup (cleared), then this runtime update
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
