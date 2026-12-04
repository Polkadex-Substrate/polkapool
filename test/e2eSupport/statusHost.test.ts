// Why the e2e status host signs its file once per test (StatusControl.signedAtS
// in e2e/support/fixtures.ts): the app reads the status file again right before
// every wallet request, and a file with the same sequence number but a new body
// is refused as a rollback. A host that re-signed on every request (the M9
// fixture did) would have stopped every flow at its first confirmation.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTNET } from '../../src/config/networks.ts';
import { StatusClient } from '../../src/chain/statusClient.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';
import { statusResponse } from '../../e2e/support/status.ts';
import { sharedFloor } from '../helpers/floorStore.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
const NET = { ...TESTNET, status: { ...TESTNET.status, publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };

function client(signedAt: () => number, nowMs: () => number) {
  return new StatusClient({
    net: NET, storage: null, floorStore: sharedFloor().store, now: nowMs,
    load: async () => JSON.parse((statusResponse('valid', pairs.map((p) => p.pem), NET.id, signedAt()) as { text: string }).text),
    verifier: async () => (await import('../../src/chain/statusVerify.ts')).statusVerifier(),
    setTimeout: () => 0, clearTimeout: () => {},
  });
}

describe('the status file the e2e host serves', () => {
  test('one signed file for the test: the read before the wallet still allows the swap', async () => {
    const t0 = Math.floor(Date.now() / 1000);
    let now = t0 * 1000;
    const c = client(() => t0, () => now);
    c.start();
    expect(await c.ensure('swap')).toBe(true);
    now += 5000;
    expect(await c.ensure('swap')).toBe(true);
    c.stop();
  });

  test('re-signed on every request: the second read is refused as a rollback and the swap stops', async () => {
    const t0 = Math.floor(Date.now() / 1000);
    let now = t0 * 1000;
    const c = client(() => Math.floor(now / 1000), () => now);
    c.start();
    expect(await c.ensure('swap')).toBe(true);
    now += 5000;
    expect(await c.ensure('swap')).toBe(false);
    expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
    c.stop();
  });

  test('the fixture signs with the per-test time, not the request time', () => {
    const src = readFileSync(join(REPO, 'e2e/support/fixtures.ts'), 'utf8');
    expect(src).toMatch(/readonly signedAtS = Math\.floor\(Date\.now\(\) \/ 1000\);/);
    expect(src).toMatch(/statusResponse\(statusHost\.scenario, testPems\(\), TESTNET\.id, statusHost\.signedAtS\)/);
  });
});
