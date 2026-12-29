// @vitest-environment happy-dom
// A visitor in a listed country reads why on every page, keeps withdrawals and Activity, and cannot start anything new (#509).
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { fetchStatusFile } from '../../src/chain/statusClient.ts';
import { preflightAdd, preflightRemove } from '../../src/core/pool/preflight.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const NOW = 1_800_000_000, SIG = `0x${'ab'.repeat(64)}`;
const keys = [1, 2, 3].map((n) => `0x${String(n).repeat(64)}`) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`];
const NET = { ...TESTNET, status: { ...TESTNET.status, publicKeys: keys, minSeq: 0 } };
const LISTED = 'New swaps, pool deposits and moves are not offered in your country. You can still withdraw from the pool and track your moves.';
const UNKNOWN = 'We could not check your country, so new swaps, pool deposits and moves are off for now. You can still withdraw from the pool and track your moves.';

async function open(path: string, blockedCountries: string[] | undefined, country: string | null) {
  vi.stubEnv('DEV', false);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ body: JSON.stringify({ v: 1, network: NET.id, seq: 5, issuedAt: NOW - 1, mode: 'normal', off: [], messageKey: null, ...(blockedCountries ? { blockedCountries } : {}) }),
    sigs: keys.slice(0, 2).map((key) => ({ key, sig: SIG })) }), { headers: country === null ? {} : { 'X-Visitor-Country': country } })));
  const f = fakeSession();
  let svc!: AppServicesValue; function Probe() { svc = useAppServices()!; return null; }
  const routes = appRoutes({ net: NET, build: { version: 'test', commit: 'abc', network: NET.id }, pathGateway: false, configOk: true,
    factories: { connect: async () => f.session, loadHash: async () => (b: Uint8Array) => blake2AsU8a(b, 512), win: null, storage: memoryStorage(), ...manualTimers(), now: () => NOW * 1000, random: () => 0.5, randomId: () => 'abcd1234',
      loadStatus: fetchStatusFile, statusVerifier: async () => () => true, statusFloor: sharedFloor().store } });
  const index = routes[0]!.children![0]!; index.element = <><Probe />{index.element}</>;
  const router = createMemoryRouter(routes, { initialEntries: ['/'] });
  render(<RouterProvider router={router} />);
  await act(async () => { await flush(); });
  if (path !== '/') await act(async () => { await router.navigate(path); await flush(); });
  return { svc: () => svc };
}
const text = () => document.body.textContent!;

test.each(['/', '/pool', '/activity', '/status', '/help'])('%s names the country, and the notice cannot be closed', async (path) => {
  await open(path, ['IN'], 'IN');
  const strip = screen.getByText(LISTED).closest('.strip')!;
  expect(strip.getAttribute('role')).toBe('note'); expect(strip.querySelector('button')).toBeNull();
});
test('an unknown country is told so', async () => { await open('/', ['IN'], null); expect(text()).toContain(UNKNOWN); expect(text()).not.toContain(LISTED); });
test('nobody else sees a word of it', async () => {
  await open('/', ['IN'], 'DE'); expect(text()).not.toMatch(/your country/); cleanup();
  await open('/', undefined, 'IN'); expect(text()).not.toMatch(/your country/);
});
test('the swap form gives the country as its reason, not a pause that will pass', async () => {
  const m = await open('/', ['IN'], 'IN');
  expect(m.svc().statusAllows()).toBe(false);
  act(() => m.svc().swap!.setText('1')); await act(async () => { await flush(); });
  expect(m.svc().swap!.getSnapshot().preflight.issues[0]).toMatchObject({ code: 'status', copyKey: 'status.country.swap' });
  expect(text()).toContain('New swaps are not offered in your country.'); expect(text()).not.toContain('right now');
});
test('the pool: adding names the country, withdrawing is not asked', () => {
  const base = { configOk: true, approvalsAllowed: true, connection: 'connected', signingIssue: null, poolCapability: true, pool: 'unknown', protection: { bps: 50, valid: true } };
  const add = (countryStop: string | null) => preflightAdd({ ...base, statusAllows: false, countryStop } as never).issues[0];
  expect(add('listed')).toMatchObject({ copyKey: 'status.country.pool' }); expect(add('unknown')).toMatchObject({ copyKey: 'status.country.unknown' }); expect(add(null)).toMatchObject({ copyKey: 'status.paused.pool' });
  expect(JSON.stringify(preflightRemove({ ...base, countryStop: 'listed' } as never))).not.toContain('country');
});
test('Status lists the countries by name', async () => {
  await open('/status', ['IN', 'US'], 'DE');
  expect(document.querySelector('[data-row="file"]')!.textContent).toContain('Not offered in: India, United States.');
});

test.each(['DE', 'IN', null])('Help names active country limits even when the visitor is %s', async (country) => {
  await open('/help', ['IN'], country);
  const item = screen.getByText('Country limits are on. Why?').closest('details')!;
  expect(item.open).toBe(false);
  expect(item.textContent).toContain('Check Status for the list.');
  expect(item.textContent).toContain('If your country is on the list or we cannot check it');
  expect(item.textContent).toContain('new swaps, pool deposits and moves');
  expect(item.textContent).toContain('withdraw from the pool');
  expect(item.textContent).toContain('track moves in Activity');
});

test('Help explains the country check without claiming limits when there is no list', async () => {
  await open('/help', undefined, 'DE');
  expect(screen.queryByText('Country limits are on. Why?')).toBeNull();
  const item = screen.getByText('Why check my country?').closest('details')!;
  expect(item.textContent).toContain('Cloudflare');
  expect(item.textContent).toContain('This app does not save or log it.');
  expect(item.textContent).toContain('only to this app');
});
