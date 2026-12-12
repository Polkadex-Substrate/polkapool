import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StatusClient, STATUS_REFRESH_MS, fetchStatusFile, type StatusClientDeps } from '../../src/chain/statusClient.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import type { StatusBody, StatusFile } from '../../src/core/status/statusFile.ts';
import { manualTimers, memoryStorage, flush } from '../helpers/fakeSession.ts';
import { legacyBody } from '../helpers/legacyStatus.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import { FLOOR_LIMIT_MS, indexedDbFloor } from '../../src/chain/statusFloor.ts';
import { IDBFactory as FakeIDBFactory } from 'fake-indexeddb';

const NOW = 1_800_000_000, SIG = `0x${'ab'.repeat(64)}`;
const keyHex = (n: number): `0x${string}` => `0x${String(n).repeat(64)}`;
const keys = [keyHex(1), keyHex(2), keyHex(3)] as const;
const key = 'polkapool:v1:polkadex-testnet:signedStatus';
const file = (p: Partial<StatusBody> = {}): StatusFile => ({ body: JSON.stringify({ v: 1, network: TESTNET.id,
  seq: 5, issuedAt: NOW - 1, mode: 'normal', off: [], messageKey: null, ...p }),
  sigs: keys.slice(0, 2).map((key) => ({ key, sig: SIG })) });
const clients: StatusClient[] = [];
afterEach(() => { for (const c of clients.splice(0)) c.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });
// The tests below pin minSeq (DECISIONS 264) so they keep testing what they name when a release raises the configured
// value; the tests at the end of this file follow the configured value.
function setup(floor = sharedFloor(), minSeq = 0) {
  const timers = manualTimers(), storage = memoryStorage(); let now = NOW * 1000;
  const load = vi.fn<StatusClientDeps['load']>(async () => file());
  const verifier = vi.fn(async () => (_m: Uint8Array, sig: string) => sig === SIG);
  const deps = { net: { ...TESTNET, status: { ...TESTNET.status, publicKeys: keys, minSeq } },
    load, verifier, storage, floorStore: floor.store, now: () => now, ...timers };
  const c = new StatusClient(deps); clients.push(c);
  return { c, deps, load, verifier, storage, floor, timers, clock: (v: number) => { now = v; } };
}
test('starts closed, verifies the fetched file, publishes status and caches only authenticated data', async () => {
  const f = setup(), listener = vi.fn(), off = f.c.subscribe(listener);
  expect(f.c.allows('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'notYetRead' });
  f.c.start(); f.c.start(); await f.c.refresh();
  expect(f.load).toHaveBeenCalledTimes(1); expect(f.load).toHaveBeenCalledWith(TESTNET.status.url, expect.any(AbortSignal));
  expect(f.c.allows('swap')).toBe(true); expect(JSON.parse(f.storage.getItem(key)!)).toEqual(file());
  expect(listener).toHaveBeenCalled(); off(); listener.mockClear(); await f.c.refresh(); expect(listener).not.toHaveBeenCalled();
});
test('a status refresh over the byte budget closes a previously verified swap gate', async () => {
  const f = setup();
  f.c.start(); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(true);
  const next = JSON.stringify(file({ seq: 6 })).padEnd(32_769);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(next)));
  f.load.mockImplementation(fetchStatusFile);
  await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'unreachable' });
  expect(f.c.allows('swap')).toBe(false);
  expect(JSON.parse(f.storage.getItem(key)!)).toEqual(file());
});

test('no configured keys never fetches or silently enables production', async () => {
  const f = setup(); const c = new StatusClient({ ...f.deps, net: { ...TESTNET, status: { ...TESTNET.status, publicKeys: null } } }); clients.push(c);
  vi.stubEnv('DEV', false); c.start(); await c.refresh(); expect(c.allows('swap')).toBe(false);
  expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'noKeys' }); expect(f.load).not.toHaveBeenCalled();
  vi.stubEnv('DEV', true); vi.spyOn(console, 'warn').mockImplementation(() => {}); expect(await c.ensure('swap')).toBe(true);
});
test('each ensure rereads status; a newly signed halt stops the next approval', async () => {
  const f = setup(); f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  f.load.mockResolvedValue(file({ seq: 6, mode: 'halt' })); expect(await f.c.ensure('swap')).toBe(false);
  expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { mode: 'halt' } });
});
test('maintenance disables only listed operations; an unknown message is rejected', async () => {
  const f = setup(); f.load.mockResolvedValue(file({ off: ['moveIn'], mode: 'maintenance', messageKey: 'status.message.maintenance' }));
  f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true); expect(f.c.allows('moveIn')).toBe(false);
  f.load.mockResolvedValue(file({ seq: 6, messageKey: 'status.message.unknown' })); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'schema' });
});
test.each([
  ['future', { issuedAt: NOW + 10 }],
  ['network', { network: 'polkadex' }],
] as const)('%s status refuses a new operation', async (reason, body) => {
  const f = setup(); f.load.mockResolvedValue(file(body)); f.c.start(); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason }); expect(f.c.allows('moveOut')).toBe(false);
});
// DECISIONS 263: minCommit is read and never enforced, so a deploy never needs a new file.
test('a minCommit is never enforced: a file opens what it says whatever build it names', async () => {
  for (const minCommit of ['abc1234', 'bbbbbbb', 'b3b63d000821']) {
    const f = setup(); f.load.mockResolvedValue(file({ minCommit })); f.c.start(); await f.c.refresh();
    expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { minCommit } }); expect(f.c.allows('swap')).toBe(true);
  }
});
test('a signed cache from long ago still sets the rollback floor; lower and conflicting same-sequence files are refused', async () => {
  const f = setup(); f.storage.setItem(key, JSON.stringify(file({ seq: 10, issuedAt: NOW - 400 * 86_400 })));
  f.c.start(); await f.c.refresh(); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  f.load.mockResolvedValue(file({ seq: 10 })); await f.c.refresh(); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  f.load.mockResolvedValue(file({ seq: 11 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
});
test('a newer signed cache from another tab is observed before every refresh', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  f.storage.setItem(key, JSON.stringify(file({ seq: 8, mode: 'halt' })));
  await f.c.refresh(); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});
test('another tab cannot replace a signed halt with different content at the same sequence', async () => {
  const f = setup(); f.load.mockResolvedValue(file({ mode: 'halt' })); f.c.start(); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(false);
  f.storage.setItem(key, JSON.stringify(file())); f.load.mockResolvedValue(file()); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});
test.each(['broken json', '{}', 'null', 'x'.repeat(32769), JSON.stringify({ ...file({ seq: 100 }), sigs: [] })])('untrusted cache cannot authorize or impose an unsigned sequence floor', async (raw) => {
  const f = setup(); f.storage.setItem(key, raw); f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
});
test('the single-file size limit also applies when restoring an oversized signed cache', async () => {
  const f = setup();
  f.storage.setItem(key, JSON.stringify(file({ seq: 100 })).padEnd(32_769));
  f.c.start(); expect(await f.c.ensure('swap')).toBe(true);
});
test('each signed file in a stored dispute has its own size limit', async () => {
  const f = setup();
  const oversized = file({ seq: 50 });
  oversized.body = oversized.body.padEnd(32_769);
  for (const record of [
    { ...oversized, conflict: file({ seq: 50, mode: 'halt' }) },
    { ...file(), conflict: oversized },
  ]) {
    f.storage.setItem(key, JSON.stringify(record));
    f.c.start(); expect(await f.c.ensure('swap')).toBe(true);
  }
});
test('storage failures keep the rollback floor in memory', async () => {
  const f = setup(); vi.spyOn(f.storage, 'getItem').mockImplementation(() => { throw new Error('private mode'); });
  vi.spyOn(f.storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  f.load.mockResolvedValue(file({ seq: 4 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(false);
});
test('null storage is supported; a bad signature, fetch failure or unavailable crypto closes the gate', async () => {
  const f = setup(), c = new StatusClient({ ...f.deps, storage: null }); clients.push(c);
  c.start(); await c.refresh(); expect(c.allows('swap')).toBe(true);
  f.load.mockResolvedValue({ ...file({ seq: 6 }), sigs: [] }); await c.refresh(); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'sig' });
  f.load.mockRejectedValue(new Error('offline')); await c.refresh(); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'unreachable' });
  f.verifier.mockRejectedValue(new Error('crypto')); await c.refresh(); expect(c.allows('swap')).toBe(false);
});
test('stale reads and a backwards clock stop authorization; the timer refreshes', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  f.clock(NOW * 1000 - 1); expect(f.c.allows('swap')).toBe(false);
  f.clock(NOW * 1000 + STATUS_REFRESH_MS); expect(f.c.allows('swap')).toBe(false);
  f.timers.runAll(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
});
test('concurrent refreshes share a request; stop aborts it and a late response cannot overwrite a restarted client', async () => {
  const f = setup(); let release!: (v: unknown) => void;
  f.load.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  f.c.start(); await flush(); const pending = f.c.refresh(); expect(f.load).toHaveBeenCalledTimes(1);
  const signal = vi.mocked(f.load).mock.calls[0]![1];
  f.c.stop(); expect(signal.aborted).toBe(true); expect(f.c.allows('swap')).toBe(false); await f.c.refresh();
  f.c.start(); await f.c.refresh(); release(file({ seq: 100, mode: 'halt' })); await pending;
  expect(f.c.allows('swap')).toBe(true); expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 5 } });
});
test('stopping while the verifier loads does not start a fetch', async () => {
  const f = setup(); let release!: () => void;
  f.verifier.mockImplementation(async () => { await new Promise<void>((r) => { release = r; }); return () => true; });
  f.c.start(); const pending = f.c.refresh(); f.c.stop(); release(); await pending;
  expect(f.load).not.toHaveBeenCalled();
});
test('a rejected request after stopping cannot replace the last verified status', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  const before = f.c.getSnapshot(); let reject!: (e: Error) => void;
  f.load.mockImplementationOnce(() => new Promise((_, r) => { reject = r; }));
  const pending = f.c.refresh(); await flush(); f.c.stop(); reject(new Error('aborted')); await pending;
  expect(f.c.getSnapshot()).toBe(before); expect(f.c.allows('swap')).toBe(false);
});
test('the HTTP adapter requires success, bounded JSON, no credentials, no redirects and a cancellation signal', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(file()))); vi.stubGlobal('fetch', fetcher);
  const signal = new AbortController().signal;
  expect(await fetchStatusFile(TESTNET.status.url, signal)).toEqual(file());
  expect(fetcher).toHaveBeenCalledWith(TESTNET.status.url, expect.objectContaining({ cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal) }));
  fetcher.mockResolvedValue(new Response('', { status: 503 })); await expect(fetchStatusFile(TESTNET.status.url, signal)).rejects.toThrow();
  fetcher.mockResolvedValue(new Response('x'.repeat(32769))); await expect(fetchStatusFile(TESTNET.status.url, signal)).rejects.toThrow('too large');
  fetcher.mockResolvedValue(new Response('not JSON')); await expect(fetchStatusFile(TESTNET.status.url, signal)).rejects.toThrow();
});

// CEO decision 2026-11-26 (DECISIONS 262): a status file has no expiry. An open file signed long ago keeps swaps
// open, refresh after refresh, until a newer signed file closes them.
test('an open file signed long ago keeps swaps open, refresh after refresh, until a newer file closes them', async () => {
  const f = setup();
  const signedAt = (seq: number, mode: string, issuedAt: number): StatusFile => ({ body: JSON.stringify({ v: 1, network: TESTNET.id, seq, issuedAt, mode, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: SIG })) });
  f.load.mockResolvedValue(signedAt(9, 'normal', NOW - 400 * 86_400)); f.c.start(); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(true);
  f.clock((NOW + 400 * 86_400) * 1000); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(true);
  f.load.mockResolvedValue(signedAt(10, 'halt', NOW + 400 * 86_400)); await f.c.refresh();
  expect(f.c.allows('swap')).toBe(false);
});

// The accepted risk (CEO decision 2026-11-26, DECISIONS 262): the floor lives in each browser. A browser that saw the
// halt refuses an older open file put back, but a first visit, a private window or cleared storage has no floor and
// takes it, so a token holder who puts an old open file back reopens swaps for new visitors until a newer file.
// That holds while the release minSeq is below the halt's sequence; DECISIONS 264 (below) closes it with a deploy.
test('first visit after a halt: an older open file put back by a token holder is accepted', async () => {
  const older = file({ seq: 5 });
  const seen = setup(); seen.load.mockResolvedValue(file({ seq: 6, mode: 'halt' })); seen.c.start(); await seen.c.refresh();
  expect(seen.c.allows('swap')).toBe(false);
  seen.load.mockResolvedValue(older); await seen.c.refresh();
  expect(seen.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  const first = setup(); first.load.mockResolvedValue(older); first.c.start(); await first.c.refresh();
  expect(first.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 5, mode: 'normal' } });
  expect(first.c.allows('swap')).toBe(true);
});

// DECISIONS 262: the files signed before the change carry expiresAt, the testnet's among them. Long after that time
// the app reads them, keeps their exact text, and the floor they set still refuses an older file.
const legacy = (seq: number): StatusFile => ({ body: legacyBody({ network: TESTNET.id, seq, issuedAt: NOW - 8 * 86_400, expiresAt: NOW - 86_400 }),
  sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: SIG })) });
test('a file signed before the change opens swaps after its expiresAt, and the floor it sets refuses an older file and other bytes at its sequence', async () => {
  const f = setup(); f.load.mockResolvedValue(legacy(2)); f.c.start(); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'verified', body: { v: 1, network: TESTNET.id, seq: 2, issuedAt: NOW - 8 * 86_400, mode: 'normal', off: [], messageKey: null } });
  expect(f.c.allows('swap')).toBe(true);
  expect(f.storage.getItem(key)).toBe(JSON.stringify(legacy(2)));
  for (const older of [legacy(1), file({ seq: 1 }), file({ seq: 2 })]) {
    f.load.mockResolvedValue(older); await f.c.refresh();
    expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  }
  f.load.mockResolvedValue(file({ seq: 3, mode: 'halt' })); await f.c.refresh();
  expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 3, mode: 'halt' } });
  expect(f.c.allows('swap')).toBe(false);
});
test('a browser that kept a file signed before the change keeps its floor', async () => {
  const f = setup(); f.storage.setItem(key, JSON.stringify(legacy(2)));
  f.load.mockResolvedValue(file({ seq: 1 })); f.c.start(); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  expect(f.c.allows('swap')).toBe(false);
});

// DECISIONS 262 and 263: the testnet's live file, sequence 1, exactly as served, carries expiresAt (4 Dec 2026 08:08 UTC)
// and minCommit b3b63d000821. With the real testnet keys and signature check it opens swaps, moves off as it says,
// before that time and after it, and the client has no build to compare minCommit with. Review M1 of DECISIONS 264:
// the test follows the configured testnet minSeq, so raising it after a halt is a one-line change: while it is 1 or
// less the file opens swaps, above 1 the same file is refused as a rollback.
test('the testnet sequence 1 file, exactly as served, verifies with the real keys: it opens swaps before and after its expiresAt while the testnet minSeq is 1 or less, and is a rollback above that', async () => {
  const served = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'status-testnet-seq1.json'), 'utf8')) as StatusFile;
  const { expiresAt } = JSON.parse(served.body) as { expiresAt: number };
  for (const nowS of [expiresAt - 3600, expiresAt + 3600, expiresAt + 365 * 86_400]) {
    const deps = { net: TESTNET, storage: memoryStorage(), floorStore: sharedFloor().store, load: async () => served, verifier: statusVerifier, now: () => nowS * 1000, ...manualTimers() };
    const c = new StatusClient(deps); clients.push(c); c.start(); await c.refresh();
    if (TESTNET.status.minSeq <= 1) {
      expect(c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 1, mode: 'maintenance', minCommit: 'b3b63d000821' } });
      expect(c.allows('swap')).toBe(true); expect(c.allows('moveIn')).toBe(false);
    } else {
      expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
      expect(c.allows('swap')).toBe(false); expect(c.allows('moveIn')).toBe(false);
    }
  }
});
// The same file under a release whose testnet minSeq is raised past it: the branch above that this release does not run.
test('the testnet sequence 1 file, exactly as served, is a rollback on a release whose testnet minSeq is 2', async () => {
  const served = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'status-testnet-seq1.json'), 'utf8')) as StatusFile;
  const net = { ...TESTNET, status: { ...TESTNET.status, minSeq: Math.max(2, TESTNET.status.minSeq) } };
  const deps = { net, storage: memoryStorage(), floorStore: sharedFloor().store, load: async () => served, verifier: statusVerifier, now: () => NOW * 1000, ...manualTimers() };
  const c = new StatusClient(deps); clients.push(c); c.start(); await c.refresh();
  expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(c.allows('swap')).toBe(false);
});

// Issue #153: with instantaneous reads the successful polling period and the failure retry delay are both 20 s, so the
// next read ends well inside the 30 s freshness limit, which stays as it was.
test('immediate reads and a failed read each schedule the next poll in 20 s, inside the unchanged 30 s limit', async () => {
  expect(STATUS_REFRESH_MS).toBe(30_000);
  const f = setup(); f.c.start(); await f.c.refresh();
  expect(f.timers.delays).toEqual([20_000]);
  f.load.mockRejectedValue(new Error('down')); f.timers.runAll(); await flush();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'unreachable' });
  f.load.mockResolvedValue(file({ seq: 6, mode: 'halt' })); f.timers.runAll(); await flush();
  expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'halt' } });
  expect(f.timers.delays).toEqual([20_000, 20_000, 20_000]);
});

// Issue #153: allows() closes once the last verified answer is 30 s old, counted from its request. Each read here is
// held open on fake timers, for 175 ms (the longest the issue measured on the live site) and for 9 s. Before the fix the
// next read started at the 30 s mark itself, so swaps read as paused for as long as it stayed open. Now it starts 20 s
// after the last request, and swaps stay open at every 50 ms step through four reads, the 30 s and 60 s marks included.
test.each([175, 9000])('a status read held open for %i ms leaves swaps open through the 30 s mark: the next read starts 20 s after the last request', async (ms) => {
  vi.useFakeTimers({ now: NOW * 1000 });
  const f = setup(), c = new StatusClient({ ...f.deps, now: () => Date.now(),
    setTimeout: (fn, delay) => setTimeout(fn, delay), clearTimeout: (h) => { clearTimeout(h as ReturnType<typeof setTimeout>); } });
  clients.push(c);
  f.load.mockImplementation(() => new Promise((resolve) => { setTimeout(() => { resolve(file()); }, ms); }));
  c.start(); await vi.advanceTimersByTimeAsync(ms);
  expect(c.allows('swap')).toBe(true);
  const paused: number[] = [];
  for (let at = ms; at < 65_000;) {
    const next = (Math.floor(at / 50) + 1) * 50;
    await vi.advanceTimersByTimeAsync(next - at); at = next;
    if (!c.allows('swap')) paused.push(at);
  }
  expect(paused.length === 0 ? 'open throughout' : `paused at ${paused[0]} ms and ${paused.length - 1} later steps`).toBe('open throughout');
  expect(f.load).toHaveBeenCalledTimes(4);
});

// Second review of #143 (thread on statusClient.ts:90): two tabs share one storage. Tab A's read is still on the way
// when tab B stores a newer halt. A's late answer, the older open file, must not lower that halt in storage or open
// swaps in A, and after a reload the stored halt is still the floor.
test('a late answer in one tab never lowers a halt another tab stored meanwhile, and a reload keeps the halt', async () => {
  const halt = file({ seq: 6, mode: 'halt' });
  const a = setup(); a.storage.setItem(key, JSON.stringify(file()));
  let answer!: (v: unknown) => void;
  a.load.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  a.c.start(); await flush(); expect(a.load).toHaveBeenCalledTimes(1);
  const tab = (served: StatusFile) => { const c = new StatusClient({ ...a.deps, load: async () => served }); clients.push(c); c.start(); return c; };
  const b = tab(halt); await b.refresh();
  expect(b.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'halt' } });
  answer(file()); await a.c.refresh();
  expect(JSON.parse(a.storage.getItem(key)!)).toEqual(halt);
  expect(a.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(a.c.allows('swap')).toBe(false);
  const reloadOld = tab(file()); await reloadOld.refresh();
  expect(reloadOld.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(reloadOld.allows('swap')).toBe(false);
  const reloadHalt = tab(halt); await reloadHalt.refresh();
  expect(reloadHalt.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'halt' } }); expect(reloadHalt.allows('swap')).toBe(false);
});

// Third review of #143 (statusClient.ts:62): an upgrade can retire a message key. A halt an older build stored keeps its
// sequence as the floor, because restoring a floor checks the schema, the network and the signatures but not the message
// key, so an older open answer is still refused. The answer itself is still refused when the app has no copy for its key.
const retired = file({ seq: 6, mode: 'halt', messageKey: 'status.message.retired' });
const stash = (f: ReturnType<typeof setup>, place: string, stored: StatusFile) => {
  if (place === 'IndexedDB') f.floor.records.set(TESTNET.id, JSON.stringify(stored)); else f.storage.setItem(key, JSON.stringify(stored));
};
describe.each(['IndexedDB', 'localStorage'])('a halt stored in %s', (place) => {
  test('whose message key this build retired keeps its floor: an older open answer is refused', async () => {
    const f = setup(); stash(f, place, retired);
    f.c.start(); await f.c.refresh();
    expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(f.c.allows('swap')).toBe(false);
    f.load.mockResolvedValue(retired); await f.c.refresh();
    expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'schema' }); expect(f.c.allows('swap')).toBe(false);
    f.load.mockResolvedValue(file({ seq: 7 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  });
  test.each([
    ['is for another network', { ...retired, body: retired.body.replace('"polkadex-testnet"', '"polkadex"') }],
    ['carries one signature', { ...retired, sigs: retired.sigs.slice(0, 1) }],
  ])('with a retired message key that %s sets no floor', async (_why, stored) => {
    const f = setup(); stash(f, place, stored);
    f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  });
});

// Third review of #143 (thread on statusClient.ts:90, DECISIONS 266): two browser processes, each with its own copy of
// localStorage, both read sequence 5. B's answer, a halt, commits first, and A's answer, the older open file, comes
// later. A's transaction reads the halt B committed, refuses the answer as a rollback, writes nothing and authorizes
// nothing, and a reload keeps the halt. A's own localStorage copy, kept for an older build, gets the halt too.
test('two processes: the other one reads the committed halt in its transaction, refuses its older answer and writes nothing', async () => {
  const floor = sharedFloor(), halt = file({ seq: 6, mode: 'halt' }), a = setup(floor), b = setup(floor);
  a.c.start(); b.c.start(); await a.c.refresh(); await b.c.refresh();
  expect([a.c.allows('swap'), b.c.allows('swap')]).toEqual([true, true]);
  let answer!: (v: unknown) => void;
  a.load.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  const late = a.c.ensure('swap'); await flush();
  b.load.mockResolvedValue(halt); expect(await b.c.ensure('swap')).toBe(false);
  expect(floor.records.get(TESTNET.id)).toBe(JSON.stringify(halt));
  answer(file()); expect(await late).toBe(false);
  expect(a.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  expect([floor.records.get(TESTNET.id), a.storage.getItem(key)]).toEqual([JSON.stringify(halt), JSON.stringify(halt)]);
  const reload = setup(floor); reload.c.start(); await reload.c.refresh();
  expect(reload.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(reload.c.allows('swap')).toBe(false);
});

// DECISIONS 266: an answer counts only once its transaction has committed. Until then the state stays as it was and
// nothing is allowed. A client stopped while its commit is pending leaves its state alone.
test('an answer counts only after its transaction commits: nothing is allowed while the commit is pending', async () => {
  const f = setup(), release = f.floor.hold();
  f.c.start(); const approval = f.c.ensure('swap'); await flush();
  expect(f.floor.decided()).toBe(1); expect(f.floor.records.size).toBe(0);
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'notYetRead' }); expect(f.c.allows('swap')).toBe(false);
  release(); expect(await approval).toBe(true); expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(file()));
  const held = f.floor.hold(), halt = file({ seq: 6, mode: 'halt' }); f.load.mockResolvedValue(halt);
  const read = f.c.refresh(); await flush(); f.c.stop(); held(); await read;
  expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 5 } }); expect(f.c.allows('swap')).toBe(false);
  expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(halt));
});

// DECISIONS 266: a transaction that aborts or fails writes nothing and closes new operations until a read commits.
test('a transaction that does not commit fails closed and writes nothing, and the next read that commits opens again', async () => {
  const f = setup(); f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  f.floor.fail(); f.load.mockResolvedValue(file({ seq: 6 })); expect(await f.c.ensure('swap')).toBe(false);
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(file()));
  expect(await f.c.ensure('swap')).toBe(true); expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(file({ seq: 6 })));
});

// DECISIONS 266: a browser that kept its floor in localStorage under an older build keeps it. That copy counts on every
// read and the transaction writes it into IndexedDB. After each commit the floor is copied back to localStorage when
// that copy is lower, so a rollback to an older build still has a floor.
test('the floor an older build kept in localStorage still counts, moves into IndexedDB, and each commit copies the floor back', async () => {
  const halt = file({ seq: 6, mode: 'halt' }), f = setup(); f.storage.setItem(key, JSON.stringify(halt));
  f.c.start(); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(halt));
  f.storage.setItem(key, JSON.stringify(file({ seq: 2 }))); await f.c.refresh(); expect(f.storage.getItem(key)).toBe(JSON.stringify(halt));
  f.load.mockResolvedValue(file({ seq: 7 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  expect([f.floor.records.get(TESTNET.id), f.storage.getItem(key)]).toEqual([JSON.stringify(file({ seq: 7 })), JSON.stringify(file({ seq: 7 }))]);
});


// Fourth review of #143 (thread on statusClient.ts:126): freshness counts from the request, not from the commit. An
// answer whose commit is held past STATUS_REFRESH_MS authorizes nothing, and a swap needs a new fetch.
test('an answer whose commit is held past the freshness window allows nothing until a new fetch', async () => {
  const f = setup(), release = f.floor.hold();
  f.c.start(); const approval = f.c.ensure('swap'); await flush();
  f.clock(NOW * 1000 + STATUS_REFRESH_MS); release();
  expect(await approval).toBe(false); expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 5 } });
  expect(await f.c.ensure('swap')).toBe(true); expect(f.load).toHaveBeenCalledTimes(2);
});

// Fourth and fifth reviews of #143: with the browser's own store, a missing IndexedDB fails the read closed at once
// and one that never answers fails it at FLOOR_LIMIT_MS (fake timers), with the storage reason. Each read ends,
// schedules the next one as always, and the next read tries IndexedDB again.
test('a browser whose IndexedDB is missing or never answers fails each read closed, schedules the next one, and the next read tries again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let idb: IDBFactory | undefined;
  const f = setup(), c = new StatusClient({ ...f.deps, floorStore: indexedDbFloor(() => idb) }); clients.push(c);
  c.start(); expect(await c.ensure('swap')).toBe(false); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  idb = { open: () => ({}) } as unknown as IDBFactory;
  const approval = c.ensure('swap'); await vi.advanceTimersByTimeAsync(FLOOR_LIMIT_MS);
  expect(await approval).toBe(false); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  expect(f.timers.delays).toEqual([20_000, 20_000]);
  idb = new FakeIDBFactory() as unknown as IDBFactory;
  expect(await c.ensure('swap')).toBe(true);
});

// Fourth review of #143 (thread on statusClient.ts:95): an answer counts only once its transaction commits. After an
// aborted write of an open file, another tab commits a signed halt at the same sequence, and the open file is refused
// against that record: signed files with other bytes at one sequence close the gate.
test('an aborted write authorizes nothing, and other bytes at the same sequence in the record close the gate', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  f.floor.fail(); f.load.mockResolvedValue(file({ seq: 6 })); expect(await f.c.ensure('swap')).toBe(false);
  f.floor.records.set(TESTNET.id, JSON.stringify(file({ seq: 6, mode: 'halt' })));
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});
test('signed files with other bytes at one sequence, in the record and the localStorage copy, close the gate until a higher one', async () => {
  const halt = file({ seq: 6, mode: 'halt' }), open = file({ seq: 6 }), f = setup();
  f.floor.records.set(TESTNET.id, JSON.stringify(halt)); f.storage.setItem(key, JSON.stringify(open)); f.c.start();
  for (const answer of [open, halt]) {
    f.load.mockResolvedValue(answer); await f.c.refresh(); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  }
  f.load.mockResolvedValue(file({ seq: 7 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
});

test.each(['commit', 'abort', 'unavailable'])('remembers a disputed sequence across refresh and reload after %s', async (outcome) => {
  const f = setup(), open = file(), halt = file({ mode: 'halt' });
  f.c.start(); await f.c.refresh();
  if (outcome === 'abort') f.floor.fail();
  if (outcome === 'unavailable') f.floor.unavailable();
  f.load.mockResolvedValue(halt);
  expect(await f.c.ensure('swap')).toBe(false);

  f.load.mockResolvedValue(open);
  expect(await f.c.ensure('swap')).toBe(false);
  f.c.stop(); f.storage.removeItem(key);
  const reload = new StatusClient(f.deps); clients.push(reload); reload.start();
  for (const answer of [open, halt]) {
    f.load.mockResolvedValue(answer);
    expect(await reload.ensure('swap')).toBe(false);
    expect(reload.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  }
  f.load.mockResolvedValue(file({ seq: 6 }));
  expect(await reload.ensure('swap')).toBe(true);
});

// Issue #153: the next read starts 20 s after the last request, 10 s before that answer stops counting.
test('a successful poll schedules its successor 20 s after its request and a failed poll waits 20 s', async () => {
  const f = setup();
  f.load.mockImplementationOnce(async () => { f.clock(NOW * 1000 + 5000); return file(); });
  f.c.start(); await f.c.refresh();
  expect(f.timers.delays.at(-1)).toBe(20_000 - 5000);
  f.load.mockRejectedValue(new Error('offline')); f.timers.runAll(); await f.c.refresh();
  expect(f.timers.delays.at(-1)).toBe(20_000);
});

test.each([
  ['missing signatures', { ...file({ mode: 'halt' }), sigs: [] }],
  ['a higher sequence', file({ seq: 7, mode: 'halt' })],
  ['another network', file({ network: 'polkadex', mode: 'halt' })],
  ['identical signed bytes', file()],
])('stored conflict evidence with %s leaves the original signed status usable', async (_why, conflict) => {
  const f = setup();
  f.floor.records.set(TESTNET.id, JSON.stringify({ ...file(), conflict }));
  f.c.start(); expect(await f.c.ensure('swap')).toBe(true);
});

test('a reload can restore a dispute from the local copy after a failed commit', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  f.floor.fail(); f.load.mockResolvedValue(file({ mode: 'halt' }));
  expect(await f.c.ensure('swap')).toBe(false);
  f.c.stop(); f.load.mockResolvedValue(file());
  const reload = new StatusClient(f.deps); clients.push(reload); reload.start();
  expect(await reload.ensure('swap')).toBe(false);
  expect(reload.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});

// Fourth review of #143: an answer that is authenticated, its schema, network and signatures good, but refused for its
// message key or a future date, authorizes nothing and still raises the floor, the rule a stored file follows.
test.each([
  ['a message key this build has no copy for', { messageKey: 'status.message.retired' }, 'schema'],
  ['a date ahead of this device', { issuedAt: NOW + 3600 }, 'future'],
] as const)('an authenticated answer refused for %s authorizes nothing and raises the floor', async (_why, p, reason) => {
  const raised = file({ seq: 6, ...p }), f = setup(); f.c.start(); await f.c.refresh();
  f.load.mockResolvedValue(raised); await f.c.refresh();
  expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason }); expect(f.c.allows('swap')).toBe(false);
  expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(raised));
  f.load.mockResolvedValue(file()); await f.c.refresh(); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});

// Second reviewer on #143 (thread on statusClient.ts:128): a shared floor that cannot be read is no evidence that no
// higher sequence exists. Tab B commits a halt, then tab A's next open fails once, while A remembers the open file and
// keeps a stale localStorage copy or none. That read authorizes nothing, and the next one finds the halt.
test.each(['a stale localStorage copy', 'no localStorage copy'])('a read that cannot reach the shared floor fails closed after another tab committed a halt, with %s, and the next read finds the halt', async (copy) => {
  const floor = sharedFloor(), a = setup(floor), b = setup(floor), halt = file({ seq: 6, mode: 'halt' });
  a.c.start(); await a.c.refresh(); expect(a.c.allows('swap')).toBe(true);
  b.load.mockResolvedValue(halt); b.c.start(); await b.c.refresh(); expect(floor.records.get(TESTNET.id)).toBe(JSON.stringify(halt));
  if (copy === 'no localStorage copy') a.storage.removeItem(key);
  floor.unavailable();
  expect(await a.c.ensure('swap')).toBe(false); expect(a.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  expect(await a.c.ensure('swap')).toBe(false); expect(a.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});

// Sixth review of #143: a halt this tab fetched and authenticated, whose floor read then failed, raises the floor in
// memory and the localStorage copy. The older open file is refused for the life of the tab and after a reload, the
// halt is written once a read commits, and the raise itself authorizes nothing.
type Setup = ReturnType<typeof setup>;
const breakOnce: Array<[string, (f: Setup) => void]> = [
  ['an aborted write', (f) => { f.floor.fail(); }],
  ['a store that could not be opened once', (f) => { f.floor.unavailable(); }],
];
test.each(breakOnce)('a halt this tab fetched but could not commit (%s) still refuses the older open file, and the next commit writes the halt', async (_how, fail) => {
  const f = setup(), halt = file({ seq: 6, mode: 'halt' }); f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  fail(f); f.load.mockResolvedValue(halt);
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  f.load.mockResolvedValue(file());
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  expect(f.floor.records.get(TESTNET.id)).toBe(JSON.stringify(halt));
});
test('a halt whose floor read failed still refuses the older open file in a tab with no localStorage at all', async () => {
  const f = setup(), c = new StatusClient({ ...f.deps, storage: null }); clients.push(c);
  c.start(); await c.refresh(); expect(c.allows('swap')).toBe(true);
  f.floor.fail(); f.load.mockResolvedValue(file({ seq: 6, mode: 'halt' }));
  expect(await c.ensure('swap')).toBe(false); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  f.load.mockResolvedValue(file());
  expect(await c.ensure('swap')).toBe(false); expect(c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});
test.each(breakOnce)('after a halt whose floor read failed (%s), a reload still refuses the older open file', async (_how, fail) => {
  const f = setup(); f.c.start(); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  fail(f); f.load.mockResolvedValue(file({ seq: 6, mode: 'halt' }));
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  f.c.stop(); const reload = new StatusClient(f.deps); clients.push(reload);
  f.load.mockResolvedValue(file()); reload.start(); await reload.refresh();
  expect(reload.allows('swap')).toBe(false); expect(reload.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
});
test('what a failed floor read keeps never authorizes: the halt shows once it commits, a higher signed open file opens swaps after a reload, and an unsigned answer keeps nothing', async () => {
  const f = setup(); f.c.start(); await f.c.refresh();
  f.floor.fail(); f.load.mockResolvedValue(file({ seq: 6, mode: 'halt' }));
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'storage' });
  expect(await f.c.ensure('swap')).toBe(false); expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'halt' } });
  f.c.stop(); const reload = new StatusClient(f.deps); clients.push(reload);
  f.load.mockResolvedValue(file({ seq: 7 })); reload.start(); await reload.refresh(); expect(reload.allows('swap')).toBe(true);
  f.floor.fail(); f.load.mockResolvedValue({ ...file({ seq: 9, mode: 'halt' }), sigs: [] }); expect(await reload.ensure('swap')).toBe(false);
  f.load.mockResolvedValue(file({ seq: 7 })); expect(await reload.ensure('swap')).toBe(true);
});

// DECISIONS 264: each release carries a minimum sequence per network (status.minSeq). After a halt the release person
// raises it to the halt file's sequence and deploys, so the accepted risk of DECISIONS 262 ends with that deploy: a
// first visit, a private window or cleared storage refuses the older open file put back in KV, as a rollback.
test('first visit below the release minSeq: an older open file put back by a token holder is refused as a rollback', async () => {
  const first = setup(sharedFloor(), 6); first.load.mockResolvedValue(file({ seq: 5 })); first.c.start(); await first.c.refresh();
  expect(first.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
  expect(first.c.allows('swap')).toBe(false); expect(await first.c.ensure('swap')).toBe(false);
  first.load.mockResolvedValue(file({ seq: 6, mode: 'halt' })); await first.c.refresh();
  expect(first.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'halt' } }); expect(first.c.allows('swap')).toBe(false);
  first.load.mockResolvedValue(file({ seq: 7 })); await first.c.refresh();
  expect(first.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 7, mode: 'normal' } }); expect(first.c.allows('swap')).toBe(true);
});
test('a file at the release minSeq opens what it says on a first visit', async () => {
  const f = setup(sharedFloor(), 6); f.load.mockResolvedValue(file({ seq: 6 })); f.c.start(); await f.c.refresh();
  expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6, mode: 'normal' } }); expect(f.c.allows('swap')).toBe(true);
});
describe.each(['IndexedDB', 'localStorage'])('a floor stored in %s', (place) => {
  const store = (f: ReturnType<typeof setup>, stored: StatusFile) => {
    if (place === 'IndexedDB') f.floor.records.set(TESTNET.id, JSON.stringify(stored)); else f.storage.setItem(key, JSON.stringify(stored));
  };
  test('below the release minSeq opens nothing: every file below minSeq is a rollback, a file at it opens', async () => {
    const f = setup(sharedFloor(), 6); store(f, file({ seq: 3 }));
    for (const seq of [3, 4, 5]) {
      f.load.mockResolvedValue(file({ seq })); f.c.start(); await f.c.refresh();
      expect(f.c.getSnapshot(), `seq ${seq}`).toEqual({ kind: 'unverified', reason: 'rollback' }); expect(f.c.allows('swap')).toBe(false);
    }
    f.load.mockResolvedValue(file({ seq: 6 })); await f.c.refresh();
    expect(f.c.getSnapshot()).toMatchObject({ kind: 'verified', body: { seq: 6 } }); expect(f.c.allows('swap')).toBe(true);
  });
  test('above the release minSeq still holds', async () => {
    const f = setup(sharedFloor(), 6); store(f, file({ seq: 9 }));
    f.load.mockResolvedValue(file({ seq: 8 })); f.c.start(); await f.c.refresh();
    expect(f.c.getSnapshot()).toEqual({ kind: 'unverified', reason: 'rollback' });
    f.load.mockResolvedValue(file({ seq: 10 })); await f.c.refresh(); expect(f.c.allows('swap')).toBe(true);
  });
});
