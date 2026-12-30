// @vitest-environment happy-dom
// FR-C2 and FR-B9 on the Status page: pool state, each transfer direction,
// the status file, the release links.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import type { StatusBody, StatusState } from '../../src/core/status/statusFile.ts';
import { formatUtc } from '../../src/core/status/view.ts';
import { amountText } from '../../src/features/swap/format.ts';
import { t } from '../../src/copy/en.ts';
import { setupM6, m6Stops } from '../helpers/m6Setup.tsx';
import { definitionListBreaches } from '../helpers/definitionLists.ts';
import { plain } from '../helpers/nb.ts';

afterEach(() => { cleanup(); m6Stops.splice(0).forEach((s) => s()); vi.restoreAllMocks(); });
const build = { version: '0.1.0', commit: 'abc1234', network: TESTNET.id };
const body = (over: Partial<StatusBody> = {}): StatusBody => ({ v: 1, network: 'polkadex-testnet', seq: 12, issuedAt: 1_700_000_000, mode: 'normal', off: [], messageKey: null, ...over });
const verified = (over: Partial<StatusBody> = {}): StatusState => ({ kind: 'verified', body: body(over) });
function statusFake(state: StatusState, allowed: (f: string) => boolean = () => state.kind === 'verified' && state.body.mode === 'normal' && state.body.off.length === 0, recent = true) {
  return { getSnapshot: () => state, allows: allowed, hasRecentStatus: () => recent, subscribe: () => () => {} } as never;
}
async function page(opts: { net?: Readonly<PolkadexNetworkConfig>; status?: StatusState; allowed?: (f: string) => boolean; bridgeReady?: boolean | null } = {}) {
  const net = opts.net ?? TESTNET;
  const m = await setupM6(net);
  const session = opts.bridgeReady === null ? null : { ...m.f.session, endpoint: () => 'wss://x', bridge: { ready: () => opts.bridgeReady ?? true } } as never;
  m.svc.session = session; m.svc.status = statusFake(opts.status ?? verified(), opts.allowed);
  render(<MemoryRouter><StatusPage net={net} build={build} loadRelease={async () => null} /></MemoryRouter>);
  return m;
}
const row = (name: string) => document.querySelector(`[data-row="${name}"]`) as HTMLElement;
const dir = (d: 'in' | 'out') => document.querySelector(`[data-direction="${d}"]`) as HTMLElement;

test('pool state: exists with reserves and the fee', async () => {
  const m = await page(); const st = m.pool.getSnapshot().state!;
  expect(within(row('pool')).getByText(plain(t('status.pool.exists', { pdex: amountText(TESTNET, st.reservePdex, 'PDEX', 'down'), usdt: amountText(TESTNET, st.reserveUsdt, 'USDT', 'down'), fee: t('pool.feeValue', { poolFee: '0.3%' }) })))).toBeTruthy();
});
test.each([
  ['loading', { pool: 'unknown', state: null, head: null }, 'pool.depth.loading'],
  ['unknown', { pool: 'unknown', state: null }, 'value.unknown'],
  ['none', { pool: 'none', state: null }, 'value.none'],
] as const)('pool state %s names no numbers', async (_n, patch, key) => {
  cleanup(); const m = await setupM6(); vi.spyOn(m.pool, 'getSnapshot').mockReturnValue({ ...m.pool.getSnapshot(), ...patch } as never);
  m.svc.status = statusFake(verified()); render(<MemoryRouter><StatusPage net={TESTNET} build={build} loadRelease={async () => null} /></MemoryRouter>);
  expect(row('pool').textContent).toContain(t(key)); expect(row('pool').textContent).not.toMatch(/PDEX and/);
});
test('the Status page keeps the pool read going while it is open and stops when it closes', async () => {
  cleanup(); const m = await setupM6(); const set = vi.spyOn(m.pool, 'setActive'); m.svc.status = statusFake(verified());
  const view = render(<MemoryRouter><StatusPage net={TESTNET} build={build} loadRelease={async () => null} /></MemoryRouter>);
  expect(set).toHaveBeenLastCalledWith(true); view.unmount(); expect(set).toHaveBeenLastCalledWith(false);
});
test('both directions open when the network, the build and the signed status all allow them', async () => {
  await page();
  for (const d of ['in', 'out'] as const) { expect(dir(d).dataset.state).toBe('open'); expect(dir(d).textContent).toContain(t('status.dir.open')); expect(dir(d).textContent).toContain(t('status.dir.why.open')); }
  expect(within(dir('in')).getByText(t('status.row.moveIn'))).toBeTruthy(); expect(within(dir('out')).getByText(t('status.row.moveOut'))).toBeTruthy();
});
test('halted status: paused, with why', async () => {
  await page({ status: verified({ mode: 'halt' }), allowed: () => false });
  for (const d of ['in', 'out'] as const) { expect(dir(d).dataset.state).toBe('paused'); expect(dir(d).textContent).toContain(t('status.dir.why.halt')); }
});
test('one direction switched off: only that one is paused', async () => {
  await page({ status: verified({ mode: 'maintenance', off: ['moveOut'] }), allowed: (f) => f !== 'moveOut' });
  expect(dir('in').dataset.state).toBe('open'); expect(dir('out').dataset.state).toBe('paused'); expect(dir('out').textContent).toContain(t('status.dir.why.switch'));
});
test('no transfer setup on the network: not available, with why', async () => {
  await page({ net: { ...TESTNET, bridge: null } });
  for (const d of ['in', 'out'] as const) { expect(dir(d).dataset.state).toBe('unavailable'); expect(dir(d).textContent).toContain(t('status.dir.unavailable')); expect(dir(d).textContent).toContain(t('status.dir.why.network')); }
});
test('runtime without the transfer feature: not available until the upgrade', async () => {
  await page({ bridgeReady: false });
  expect(dir('in').dataset.state).toBe('unavailable'); expect(dir('in').textContent).toContain(t('status.dir.why.upgrade'));
});
test('before the connection exists the direction is not known yet', async () => {
  await page({ bridgeReady: null });
  expect(dir('in').dataset.state).toBe('unknown'); expect(dir('in').textContent).toContain(t('value.unknown')); expect(dir('in').textContent).toContain(t('status.dir.why.connecting'));
});
test('a switched-off feature flag is not available', async () => {
  await page({ net: { ...TESTNET, features: { ...TESTNET.features, moveOut: false } } });
  expect(dir('out').dataset.state).toBe('unavailable'); expect(dir('out').textContent).toContain(t('status.dir.why.off')); expect(dir('in').dataset.state).toBe('open');
});
test('status file: mode, number, when it was signed, what is off and the notice', async () => {
  await page({ status: verified({ mode: 'maintenance', off: ['swap', 'poolAdd'], messageKey: 'status.message.maintenance' }), allowed: () => false });
  const text = row('file').textContent!;
  expect(text).toContain(t('status.file.summary', { mode: t('status.mode.maintenance'), seq: '12', when: formatUtc(1_700_000_000) }));
  expect(text).toContain(t('status.file.off', { list: `${t('status.feature.swap')}, ${t('status.feature.poolAdd')}` }));
  expect(text).toContain(t('status.message.maintenance'));
});
test('the number and the date of the status file wait under Details', async () => {
  await page();
  const details = row('file').querySelector('details')!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain('Status file: Normal, number 12, issued 2023-11-14 22:13 UTC.');
  expect(row('file').querySelector('dd')!.firstChild!.textContent).toBe('Nothing is switched off.');
});
test('a halt says that everything new is off, also when the file lists no single part', async () => {
  await page({ status: verified({ mode: 'halt' }), allowed: () => false });
  expect(row('file').textContent).toContain('All new swaps, pool deposits and moves are switched off.');
  expect(row('file').textContent).not.toContain('Nothing is switched off');
});
test('swaps and pool deposits have their own rows, because each has its own switch', async () => {
  await page({ status: verified({ mode: 'maintenance', off: ['poolAdd'] }), allowed: (f) => f !== 'poolAdd' });
  expect(document.querySelector('[data-status-gate]')!.textContent).toBe('New swaps are on.');
  expect(row('poolAdd').textContent).toContain('You cannot add to the pool right now. You can still withdraw.');
  cleanup(); m6Stops.splice(0).forEach((s) => s());
  await page({ status: verified({ mode: 'maintenance', off: ['swap'] }), allowed: (f) => f !== 'swap' });
  expect(document.querySelector('[data-status-gate]')!.textContent).toBe('New swaps are off.');
  expect(row('poolAdd').textContent).toContain('You can add to the pool.');
});

const now = () => document.querySelector<HTMLElement>('.status-now')!;
const ready = { signing: { ok: true }, swap: { ok: true } } as never;
test('the first line answers before any row, and is not announced', async () => {
  const net = { ...TESTNET };
  const m = await setupM6(net);
  m.svc.session = { ...m.f.session, endpoint: () => 'wss://x', bridge: { ready: () => true } } as never;
  m.svc.status = statusFake(verified()); m.svc.capabilities = ready;
  render(<MemoryRouter><StatusPage net={net} build={build} loadRelease={async () => null} /></MemoryRouter>);
  expect(now().textContent).toBe('All open. You can swap, use the pool and move tokens.');
  expect(now().querySelector('.dot-ok')).toBeTruthy();
  expect(now().closest('[role="status"], [aria-live]')).toBeNull();
  expect(now().compareDocumentPosition(document.querySelector('dl')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
test.each([
  ['one part off', {}, verified({ mode: 'maintenance', off: ['moveOut'] }), (f: string) => f !== 'moveOut', 'Off right now: moves out of Polkadex. The rest is open.'],
  ['a halt', {}, verified({ mode: 'halt' }), () => false, 'New swaps and moves are off for now. You can still withdraw from the pool.'],
  ['connecting', { conn: 'connecting' }, verified(), () => true, 'We are checking. This can take a moment.'],
  ['offline', { conn: 'offline' }, verified(), () => true, 'The app is not connected to Polkadex. You cannot start anything new until it is.'],
  ['the engine did not load', { sessionLoadFailed: true }, verified(), () => true, 'A part of this app did not load. Reload the page.'],
  ['the wallet code did not load', { hash: null, hashLoadFailed: true, swap: null, pool: null }, verified(), () => true, 'A part of this app did not load. Reload the page.'],
  ['the look-only preview', { configOk: false }, verified(), () => true, 'New swaps and moves are not open on this network yet.'],
  ['approvals not known yet', { capabilities: null }, verified(), () => true, 'We are checking. This can take a moment.'],
  ['a network update being checked', { capabilities: { signing: { ok: false, reason: 'runtime.checking' }, swap: { ok: true } } }, verified(), () => true, 'We are checking. This can take a moment.'],
  ['approvals not supported', { capabilities: { signing: { ok: false, reason: 'runtime.approvalsUnavailable' }, swap: { ok: true } } }, verified(), () => true, 'You cannot approve on Polkadex right now. See Network checks below.'],
  ['a copy of the app that may not approve', { approvalsAllowed: false }, verified(), () => true, 'You cannot approve on Polkadex right now. See Network checks below.'],
  ['a status file that could not be read', {}, { kind: 'unverified', reason: 'unreachable' } as StatusState, () => false, 'We could not check for pauses, so new swaps and moves are off for now.'],
  ['a status answer that is too old', { stale: true }, verified(), () => false, 'We are checking. This can take a moment.'],
] as const)('the first line for %s', async (_name, over, status, allowed, line) => {
  const m = await setupM6(TESTNET, { capabilities: ready, ...over } as never);
  m.svc.session = { ...m.f.session, endpoint: () => 'wss://x', bridge: { ready: () => true } } as never;
  m.svc.status = statusFake(status, allowed, !('stale' in over));
  render(<MemoryRouter><StatusPage net={TESTNET} build={build} loadRelease={async () => null} /></MemoryRouter>);
  expect(now().textContent).toBe(line);
  expect(now().querySelector('.dot-ok')).toBeNull();
});

// Status asks the pages' own checks, so it can never be kinder than their buttons (review of #522).
async function live(over: Record<string, unknown> = {}, patch: (m: Awaited<ReturnType<typeof setupM6>>) => void = () => {}, net: Readonly<PolkadexNetworkConfig> = TESTNET) {
  const m = await setupM6(net, { capabilities: ready, ...over } as never);
  m.svc.session = { ...m.f.session, endpoint: () => 'wss://x', bridge: { ready: () => true } } as never;
  m.svc.status = statusFake(verified()); patch(m);
  render(<MemoryRouter><StatusPage net={net} build={build} loadRelease={async () => null} /></MemoryRouter>);
}
const snapshots = (swapCode: string | null, addCode: string | null, removeCode: string | null, more: Record<string, unknown> = {}) => (m: Awaited<ReturnType<typeof setupM6>>) => {
  const issues = (code: string | null) => (code ? [{ code, severity: 'block', copyKey: 'x', vars: {} }] : []);
  const s = m.swap.getSnapshot(), p = m.pool.getSnapshot();
  vi.spyOn(m.swap, 'getSnapshot').mockReturnValue({ ...s, preflight: { ...s.preflight, issues: issues(swapCode) } } as never);
  vi.spyOn(m.pool, 'getSnapshot').mockReturnValue({ ...p, add: { ...p.add, issues: issues(addCode) }, remove: { ...p.remove, issues: issues(removeCode) }, ...more } as never);
};
const gate = () => document.querySelector('[data-status-gate]')!.textContent;
test('a halt keeps swaps and deposits off while the next status read is pending', async () => {
  await live({}, (m) => { m.svc.status = statusFake(verified({ mode: 'halt' }), () => false, false); });
  expect(gate()).toBe('New swaps are off.');
  expect(row('poolAdd').textContent).toContain('You cannot add to the pool right now.');
});
test('between two reads of a status file the rows say checking, never on; a file that closes them still says off', async () => {
  await live({}, (m) => { m.svc.status = statusFake(verified(), () => false, false); });
  expect(gate()).toBe('We are checking.'); expect(row('poolAdd').textContent).toContain('We are checking.');
  cleanup(); m6Stops.splice(0).forEach((s) => s());
  await live({}, (m) => { m.svc.status = statusFake(verified({ mode: 'maintenance', off: ['swap'] }), () => false, false); });
  expect(gate()).toBe('New swaps are off.'); expect(row('poolAdd').textContent).toContain('We are checking.');
  cleanup(); m6Stops.splice(0).forEach((s) => s());
  await live({}, (m) => { m.svc.status = statusFake({ kind: 'unverified', reason: 'unreachable' }, () => false, false); });
  expect(gate()).toBe('New swaps are off.');
  cleanup(); m6Stops.splice(0).forEach((s) => s());
  await live({ conn: 'offline' }, (m) => { m.svc.status = statusFake(verified(), () => false, false); });
  expect(gate()).toBe('New swaps are off.');
});
test('no pool: swaps and deposits are off, and nobody is told they can withdraw', async () => {
  await live({}, snapshots('noPool', 'noPool', 'noPool', { pool: 'none', state: null }));
  expect(now().textContent).toBe('Off right now: swaps, pool deposits. The rest is open.');
  expect(gate()).toBe('New swaps are off.'); expect(row('poolAdd').textContent).toContain('You cannot add to the pool right now.');
  expect(document.body.textContent).not.toContain('You can still withdraw');
});
test('settings that do not match the live network: nothing is called open', async () => {
  await live({}, snapshots('config', 'config', 'config', { selfCheckProblems: ['USDT not configured'] }));
  expect(now().textContent).toBe('This app does not match the network, so nothing new can start.');
  expect(gate()).toBe('New swaps are off.');
});
test('a price check that stops swaps also stops the first line from saying open', async () => {
  await live({}, snapshots(null, null, null, { integrity: { block: 'mismatch' } }));
  expect(now().textContent).toBe('A price check has stopped swaps and pool changes for now.');
});
test('offline: no row says that something can start, and the first line agrees', async () => {
  await live({ conn: 'offline' }, snapshots('offline', 'offline', 'offline'));
  expect(gate()).toBe('New swaps are off.'); expect(row('poolAdd').textContent).toMatch(/You cannot add to the pool right now\.$/);
});
test('a shared link that may not approve: the Approvals row and the moves say so too', async () => {
  await live({ approvalsAllowed: false });
  expect(now().textContent).toBe('You cannot approve on Polkadex right now. See Network checks below.');
  expect(document.body.textContent).toContain(t('shell.pathGateway'));
  expect(document.body.textContent).not.toContain('This app supports the network version.');
  for (const d of ['in', 'out'] as const) { expect(dir(d).dataset.state).toBe('paused'); expect(dir(d).textContent).toContain('This copy of the app cannot approve.'); }
  expect(gate()).toBe('New swaps are off.');
});
test('the preview says it is not open yet, in the Approvals row too', async () => {
  await live({ configOk: false });
  expect(document.body.textContent).toContain(t('shell.previewClosed'));
  expect(document.body.textContent).not.toContain('You can still withdraw');
});
test('a limited test is never called open to all', async () => {
  await live({}, () => {}, { ...TESTNET, trial: { wallets: [], maxSwapUsdt: 1n } });
  expect(now().textContent).toBe('This is a limited test. Only approved wallets can swap or add to the pool.');
});

test('status file normal with nothing off says nothing is off', async () => {
  await page();
  expect(row('file').textContent).toContain(t('status.file.none')); expect(row('file').textContent).not.toContain('Switched off');
});
// Every reason the client can give, the storage reason of DECISIONS 266 among them, shows its own line.
test.each(['schema', 'sig', 'future', 'rollback', 'network', 'noKeys', 'unreachable', 'notYetRead', 'storage'] as const)('status file that could not be verified (%s) says why, and shows no number', async (reason) => {
  await page({ status: { kind: 'unverified', reason }, allowed: () => false });
  expect(row('file').textContent).toContain(t(`status.file.unverified.${reason}`)); expect(row('file').textContent).not.toMatch(/number/i);
});
test('the release notes link comes from config; without one there is no row', async () => {
  await page();
  expect(row('notes')).toBeNull();
  cleanup(); m6Stops.splice(0).forEach((s) => s());
  await page({ net: { ...TESTNET, release: { notesUrl: 'https://example.org/notes', publishUrl: null } } });
  const link = within(row('notes')).getByRole('link', { name: t('status.notes.link') });
  expect(link.getAttribute('href')).toBe('https://example.org/notes'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

test('every definition list on the page is valid markup: only dt, dd or div wrappers of dt and dd, none with a role (axe definition-list)', async () => {
  await page();
  expect(document.querySelectorAll('dl').length).toBeGreaterThan(0);
  expect(definitionListBreaches(document)).toEqual([]);
});
test('the connection row says the state in words and is not a live region (the top bar badge announces it, UI-21)', async () => {
  await page();
  const first = document.querySelector('.status-row') as HTMLElement;
  expect(within(first).queryByRole('status')).toBeNull();
  expect(first.querySelector('dd')!.textContent).toContain(t('status.conn.connected', { endpoint: 'wss://x' }));
});
test('the definition-list checker names each kind of breach', () => {
  document.body.innerHTML = '<dl><p>x</p><dd role="status">a</dd><div><span>y</span><dt role="x">b</dt></div><script></script></dl>';
  expect(definitionListBreaches(document)).toEqual([
    'dl#0: <p> is a direct child', 'dl#0: <dd> carries role="status"',
    'dl#0: <div> wraps <span>', 'dl#0: <div><dt> carries role="x"',
  ]);
  document.body.innerHTML = '';
});

test.each([verified(), verified({ off: ['swap'] })])('connection and action states precede a single endpoint in diagnostics', async status => {
  await page({ status });
  const terms = Array.from(document.querySelectorAll('dt')).map(el => el.textContent);
  expect(terms.slice(0, 2)).toEqual([t('status.row.connection'), t('status.row.newOps')]);
  expect(terms).toContain(t('status.row.checks'));
  expect(terms).toContain(t('status.row.runtimeCheck'));
  expect(document.body.textContent?.split('wss://x')).toHaveLength(2);
});
