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
  'rpc_methods', 'state_call', 'state_getMetadata', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion'];
const sockets: MemorySocket[] = [];
let metadataDelayMs = 0;
let metadataRequested = () => {};
let stallVersionedMetadata = false;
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
      case 'chain_getBlockHash': result = fixture.genesisHash; break;
      case 'state_getRuntimeVersion': result = runtime; break;
      case 'system_chain': result = 'Polkadex Testnet'; break;
      case 'system_properties': result = { ss58Format: 88, tokenDecimals: 12, tokenSymbol: 'PDEX' }; break;
      case 'rpc_methods': result = { methods }; break;
      case 'state_getMetadata': result = fixture.metadata; break;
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
