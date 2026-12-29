// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { AppServicesProvider, useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
import { STATUS_REFRESH_MS } from '../../src/chain/statusClient.ts';
import type { SigVerifier } from '../../src/core/status/statusFile.ts';
import { formatUtc } from '../../src/core/status/view.ts';
import { t } from '../../src/copy/en.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import type { FloorStore } from '../../src/chain/statusFloor.ts';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
const key = (n: number): `0x${string}` => `0x${String(n).repeat(64)}`;
const keys = [key(1), key(2), key(3)] as const;
// minSeq is pinned (DECISIONS 264, review M1): these tests keep testing what they name when a release raises it.
const KEYED = { ...TESTNET, status: { ...TESTNET.status, publicKeys: keys, minSeq: 0 } };

interface Mount { load(): Promise<unknown>; nowS: number; now?: () => number; net?: Readonly<PolkadexNetworkConfig>; verifier?: () => Promise<SigVerifier>; commit?: string; statusFloor?: FloorStore | null }
/** The Status page of a production build with the real status client. By default three made-up keys, and any signature passes.
 * `statusFloor`: a store of its own by default, null for the app's own, IndexedDB, which this test browser lacks. */
function mount(o: Mount) {
  vi.stubEnv('DEV', false);
  const net = o.net ?? KEYED, commit = o.commit ?? 'abc1234', loadStatus = vi.fn(o.load);
  const f = fakeSession(), timers = manualTimers();
  const factories = { connect: async () => f.session, loadHash: async () => (b: Uint8Array) => blake2AsU8a(b, 512),
    win: null, storage: memoryStorage(), ...timers, now: o.now ?? (() => o.nowS * 1000), random: () => 0.5, randomId: () => 'unused',
    loadStatus, statusVerifier: o.verifier ?? (async () => () => true), ...(o.statusFloor === null ? {} : { statusFloor: o.statusFloor ?? sharedFloor().store }) };
  let services: AppServicesValue | null = null;
  function Probe() { services = useAppServices(); return <StatusPage net={net} build={{ version: 'test', commit, network: net.id }} />; }
  render(<AppServicesProvider net={net} configOk approvalsAllowed appCommit={commit} factories={factories}><Probe /></AppServicesProvider>);
  return { loadStatus, timers, services: () => services! };
}

test('production status fetch enables configured operations, then a signed halt closes them without replacing live controllers', async () => {
  let seq = 1, mode = 'normal'; const now = 1_800_000_000;
  const m = mount({ nowS: now, load: async () => ({ body: JSON.stringify({ v: 1, network: KEYED.id, seq, mode, issuedAt: now - 1, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: `0x${'ab'.repeat(64)}` })) }) });
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy();
  await act(async () => { await flush(); });
  expect(m.loadStatus).toHaveBeenCalledTimes(1);
  expect(screen.getByText(t('status.newOps.on'))).toBeTruthy(); expect(m.services().statusAllows()).toBe(true);
  expect(document.querySelector('.status-now')!.textContent).toBe(t('status.now.checking')); // no block yet, so the pool is not read
  const swap = m.services().swap!; act(() => swap.setText('1'));
  mode = 'halt'; seq = 2;
  await act(async () => { m.timers.runAll(); await flush(); });
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy(); expect(m.services().statusAllows()).toBe(false);
  expect(m.services().swap).toBe(swap); expect(swap.getSnapshot().form.text).toBe('1');
});

// DECISIONS 262 and 263: the testnet's live status file, sequence 1, exactly as served (test/fixtures/status-testnet-seq1.json),
// carries expiresAt (4 Dec 2026 08:08 UTC) and minCommit b3b63d000821. Checked with the real testnet keys and the
// real signature check, past that time, on the build it names and on later ones (a7e32ec is live now, 166a0a9 is
// main): swaps on, moves off as it says, and the Status page says when it was issued. Review M1 of DECISIONS 264: the
// test follows the configured testnet minSeq; above 1 the same file is refused as a rollback, so raising it after a
// halt needs no test edit.
const SEQ1 = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'status-testnet-seq1.json'), 'utf8');
test.each([
  ['b3b63d000821', 1], ['b3b63d000821', 365], ['a7e32ec3a1d7', 1], ['166a0a992446', 365],
] as const)('the testnet sequence 1 file, exactly as served, opens swaps on build %s %i day(s) after its expiresAt while the testnet minSeq is 1 or less', async (commit, days) => {
  const { issuedAt, expiresAt } = JSON.parse((JSON.parse(SEQ1) as { body: string }).body) as { issuedAt: number; expiresAt: number };
  const m = mount({ net: TESTNET, verifier: statusVerifier, commit, nowS: expiresAt + days * 86_400, load: async () => JSON.parse(SEQ1) });
  await act(async () => { await flush(); });
  if (TESTNET.status.minSeq > 1) {
    expect(document.querySelector('[data-row="file"]')!.textContent).toContain(t('status.file.unverified.rollback'));
    expect(screen.getByText(t('status.newOps.off'))).toBeTruthy(); expect(m.services().statusAllows()).toBe(false);
    return;
  }
  expect(screen.getByText(t('status.newOps.on'))).toBeTruthy();
  expect(m.services().statusAllows()).toBe(true); expect(m.services().status!.allows('moveIn')).toBe(false);
  expect(document.querySelector('[data-row="file"]')!.textContent).toContain(t('status.file.summary', { mode: t('status.mode.maintenance'), seq: '1', when: formatUtc(issuedAt) }));
});

// DECISIONS 264 and review L5: a release whose minSeq is above the served file refuses it on a first visit, and the
// Status page's rollback line covers that case too (this browser has seen nothing older).
test('a first visit below the release minSeq keeps new operations off, and the rollback line names this version of the app', async () => {
  const now = 1_800_000_000;
  const m = mount({ nowS: now, net: { ...KEYED, status: { ...KEYED.status, minSeq: 5 } }, load: async () => ({ body: JSON.stringify({ v: 1, network: KEYED.id, seq: 4, mode: 'normal', issuedAt: now - 1, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: `0x${'ab'.repeat(64)}` })) }) });
  await act(async () => { await flush(); });
  expect(document.querySelector('[data-row="file"]')!.textContent).toContain(t('status.file.unverified.rollback'));
  expect(t('status.file.unverified.rollback')).toContain('this version of the app');
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy(); expect(m.services().statusAllows()).toBe(false);
});

// DECISIONS 266: the app keeps its floor in the store it is given, which every tab and every reload share. After a
// reload with nothing in localStorage the halt read before is still the floor, so the older open answer is refused.
test('a reload keeps the halt the shared floor holds, with nothing in localStorage', async () => {
  const floor = sharedFloor(), now = 1_800_000_000;
  const signed = (seq: number, mode: string) => ({ body: JSON.stringify({ v: 1, network: KEYED.id, seq, mode, issuedAt: now - 1, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: `0x${'ab'.repeat(64)}` })) });
  const first = mount({ nowS: now, statusFloor: floor.store, load: async () => signed(2, 'halt') });
  await act(async () => { await flush(); });
  expect(first.services().statusAllows()).toBe(false); expect(floor.records.size).toBe(1);
  cleanup();
  const reload = mount({ nowS: now, statusFloor: floor.store, load: async () => signed(1, 'normal') });
  await act(async () => { await flush(); });
  expect(screen.getByText(t('status.file.unverified.rollback'))).toBeTruthy(); expect(reload.services().statusAllows()).toBe(false);
});

// Second reviewer on #143: a browser that cannot read IndexedDB cannot swap. With the app's own store and no IndexedDB
// in this test browser, a signed open file authorizes nothing, and the Status page says why.
test('a browser with no IndexedDB keeps new operations off, and the Status page says why', async () => {
  const now = 1_800_000_000;
  const m = mount({ nowS: now, statusFloor: null, load: async () => ({ body: JSON.stringify({ v: 1, network: KEYED.id, seq: 1, mode: 'normal', issuedAt: now - 1, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: `0x${'ab'.repeat(64)}` })) }) });
  await act(async () => { await flush(); });
  expect(document.querySelector('[data-row="file"]')!.textContent).toContain(t('status.file.unverified.storage'));
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy(); expect(m.services().statusAllows()).toBe(false);
});

// Issue #153: the Swap and Pool checks run again as soon as the status answer changes, not at the next block or input.
// An answer that has gone stale pauses them on the next input. The read that comes back with the same open file clears
// that at once, a signed halt shows at once, and a newer open file clears it again. No head arrives in between.
test('a status change runs the Swap and Pool checks again at once: a late read clears a paused line, and a signed halt shows straight away', async () => {
  let seq = 1, mode = 'normal', ms = 1_800_000_000 * 1000; const now = 1_800_000_000;
  const m = mount({ nowS: now, now: () => ms, load: async () => ({ body: JSON.stringify({ v: 1, network: KEYED.id, seq, mode, issuedAt: now - 1, off: [], messageKey: null }),
    sigs: keys.slice(0, 2).map((k) => ({ key: k, sig: `0x${'ab'.repeat(64)}` })) }) });
  await act(async () => { await flush(); });
  const { swap, pool, status } = m.services();
  const checks = () => [swap!.getSnapshot().preflight.issues[0]?.code, pool!.getSnapshot().add.issues[0]?.code];
  expect(m.services().statusAllows()).toBe(true); expect(checks()).not.toContain('status');
  ms += STATUS_REFRESH_MS; act(() => { swap!.setText('1'); pool!.setAddText('PDEX', '1'); });
  expect(m.services().statusAllows()).toBe(false); expect(checks()).toEqual(['status', 'status']);
  await act(async () => { await status!.refresh(); });
  expect(m.services().statusAllows()).toBe(true); expect(checks()).not.toContain('status');
  mode = 'halt'; seq = 2; await act(async () => { await status!.refresh(); });
  expect(m.services().statusAllows()).toBe(false); expect(checks()).toEqual(['status', 'status']);
  mode = 'normal'; seq = 3; await act(async () => { await status!.refresh(); });
  expect(m.services().statusAllows()).toBe(true); expect(checks()).not.toContain('status');
});
