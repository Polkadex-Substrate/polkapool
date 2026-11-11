import { afterEach, expect, test, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { createBridgeChain } from '../../src/bridge/polkadex.ts';
import { createRpcHandler, loadFixture } from '../../e2e/support/fakeChain.ts';
import { recoveryFixture } from '../../e2e/support/recoveryFixture.ts';

afterEach(() => { vi.unstubAllGlobals(); });
const base = loadFixture(fileURLToPath(new URL('../../', import.meta.url)));

test('the recovery fixture exposes the metadata needed to open Across networks through the real client without authorizing a transfer', async () => {
  const original = JSON.stringify(base), fixture = recoveryFixture(base), rpc = createRpcHandler(fixture), calls: string[] = [];
  class MemorySocket {
    onopen: (() => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readyState = 0;
    constructor() { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
    close() { this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
    send(body: string) { calls.push(JSON.parse(body).method); for (const out of rpc(body)) queueMicrotask(() => this.onmessage?.({ data: out })); }
  }
  vi.stubGlobal('WebSocket', MemorySocket);
  const { connectPolkadex, browserDeps } = await import('../../src/chain/client.ts');
  const client = await connectPolkadex(TESTNET, browserDeps());
  try {
    expect(client.state()).toBe('connected'); expect(client.capabilities().swap.ok).toBe(true);
    const bridge = createBridgeChain(client); expect(bridge.ready()).toBe(true);
    // Declarations open the saved-recovery UI. Empty values still cannot supply a usable route.
    await expect(bridge.route('USDT')).rejects.toThrow();
    expect(calls).not.toContain('author_submitAndWatchExtrinsic'); expect(JSON.stringify(base)).toBe(original);
  } finally { await client.close(); }
});
