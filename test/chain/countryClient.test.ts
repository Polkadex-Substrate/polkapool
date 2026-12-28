// The app reads the country from the answer that carried the status file, so the two are never of different times (#509).
import { afterEach, expect, test, vi } from 'vitest';
import { StatusClient, fetchStatusFile, type StatusClientDeps } from '../../src/chain/statusClient.ts';
import { TESTNET } from '../../src/config/networks.ts';
import type { StatusFile } from '../../src/core/status/statusFile.ts';
import { manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';

const NOW = 1_800_000_000, SIG = `0x${'ab'.repeat(64)}`;
const keys = [1, 2, 3].map((n) => `0x${String(n).repeat(64)}`) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`];
const file = (p: Record<string, unknown> = {}): StatusFile => ({ body: JSON.stringify({ v: 1, network: TESTNET.id, seq: 5, issuedAt: NOW - 1, mode: 'normal', off: [], messageKey: null, ...p }),
  sigs: keys.slice(0, 2).map((key) => ({ key, sig: SIG })) });
const clients: StatusClient[] = [];
afterEach(() => { for (const c of clients.splice(0)) c.stop(); vi.unstubAllGlobals(); });
let served: { file: StatusFile; country: string | null };
const serve = (f: StatusFile, country: string | null) => { served = { file: f, country }; };
function client(load: StatusClientDeps['load'] = fetchStatusFile) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(served.file), { headers: served.country === null ? {} : { 'X-Visitor-Country': served.country } })));
  const storage = memoryStorage();
  const c = new StatusClient({ net: { ...TESTNET, status: { ...TESTNET.status, publicKeys: keys, minSeq: 0 } }, load, storage,
    verifier: async () => (_m: Uint8Array, sig: string) => sig === SIG, floorStore: sharedFloor().store, now: () => NOW * 1000, ...manualTimers() });
  clients.push(c); c.start(); return { c, storage };
}

test('no list: the country changes nothing and is not kept anywhere', async () => {
  serve(file(), 'IN'); const { c, storage } = client(); await c.refresh();
  expect(c.allows('swap')).toBe(true); expect(c.getSnapshot()).not.toHaveProperty('country');
  expect(JSON.stringify([...storage.m])).not.toMatch(/country/i);
});
test('a listed country is stopped, another goes on, and each read uses the country of its own answer', async () => {
  serve(file({ blockedCountries: ['IN'] }), 'IN'); const { c } = client(); await c.refresh();
  for (const f of ['swap', 'poolAdd', 'moveIn', 'moveOut', 'routeBuy', 'routeSell'] as const) expect(c.allows(f), f).toBe(false);
  expect(c.hasRecentStatus()).toBe(true);
  serve(file({ blockedCountries: ['IN'] }), 'DE'); await c.refresh(); expect(c.allows('swap')).toBe(true);
  serve(file({ blockedCountries: ['IN'] }), null); await c.refresh(); expect(c.allows('swap')).toBe(false);
});
test.each(['XX', 'in', 'IND', 'T1'])('a country header of %s counts as unknown', async (value) => {
  serve(file({ blockedCountries: ['US'] }), value); const { c } = client(); await c.refresh();
  expect(c.getSnapshot()).toMatchObject({ country: null }); expect(c.allows('swap')).toBe(false);
});
test('a list that arrives between the review and the signature stops it, and lifting the list lets it go on', async () => {
  serve(file(), 'IN'); const { c } = client(); await c.refresh(); expect(await c.ensure('swap')).toBe(true);
  serve(file({ seq: 6, blockedCountries: ['IN'] }), 'IN'); expect(await c.ensure('swap')).toBe(false);
  serve(file({ seq: 7 }), 'IN'); expect(await c.ensure('swap')).toBe(true);
});
test('an answer that is no object, or a loader that names no country, is handled', async () => {
  serve('text' as never, 'IN'); const a = client(); await a.c.refresh(); expect(a.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'schema' });
  const b = client(async () => file({ blockedCountries: ['IN'] })); await b.c.refresh(); expect(b.c.getSnapshot()).toMatchObject({ country: null });
});
