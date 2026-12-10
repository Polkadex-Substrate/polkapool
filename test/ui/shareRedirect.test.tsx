// @vitest-environment happy-dom
// Opening a share address (/pool) loads the same app bundle; before anything renders, main.tsx replaces the URL
// with the hash route (/#/pool) through history.replaceState: no reload and no inline script (the CSP forbids
// one). Hash links, unknown paths and the root are left exactly as they are (issue #187, DECISIONS 279).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ render: vi.fn(), seen: [] as string[] }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: mocks.render }) }));
vi.mock('../../src/App.tsx', () => ({ App: () => null }));
vi.mock('../../src/config/validate.ts', () => ({ validateNetwork: () => ({ ok: true, problems: [] }) }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mocks.render.mockReset();
  mocks.seen.length = 0;
  // What the router will read: the URL at the moment the app first renders.
  mocks.render.mockImplementation(() => { mocks.seen.push(`${window.location.pathname}${window.location.search}${window.location.hash}`); });
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

async function boot(network: 'polkadex-testnet' | 'polkadex', at: string) {
  window.history.replaceState(null, '', at);
  const replace = vi.spyOn(window.history, 'replaceState');
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  vi.resetModules();
  for (const [key, value] of Object.entries({ __APP_VERSION__: 'test', __APP_COMMIT__: 'abc', __NETWORK_ID__: network, __POLKADEX_RPC_URL__: '' })) vi.stubGlobal(key, value);
  await import('../../src/main.tsx');
  return { replace, assign, reload, url: `${window.location.pathname}${window.location.search}${window.location.hash}` };
}

test.each([
  ['polkadex-testnet', '/pool', '/#/pool'],
  ['polkadex-testnet', '/activity', '/#/activity'],
  ['polkadex-testnet', '/status', '/#/status'],
  ['polkadex-testnet', '/help', '/#/help'],
  ['polkadex-testnet', '/faucet', '/#/faucet'],
  ['polkadex-testnet', '/swap', '/#/'],
  ['polkadex', '/pool', '/#/pool'],
  ['polkadex', '/swap', '/#/'],
] as const)('%s: %s opens as %s, replaced in place before the first render', async (network, at, to) => {
  const r = await boot(network, at);
  expect(r.url).toBe(to);
  expect(r.replace).toHaveBeenCalledTimes(1);
  expect(r.replace).toHaveBeenCalledWith(null, '', to);
  expect(r.assign).not.toHaveBeenCalled();
  expect(r.reload).not.toHaveBeenCalled();
  expect(mocks.seen).toEqual([to]);
  expect(mocks.render.mock.calls[0]![0].props.children.props.pathGateway).toBe(false);
});

test.each([
  ['polkadex-testnet', '/'],
  ['polkadex-testnet', '/#/pool'],
  ['polkadex-testnet', '/pool#/activity'],
  ['polkadex-testnet', '/nope'],
  ['polkadex-testnet', '/pool/'],
  ['polkadex-testnet', '/index.html'],
  ['polkadex', '/faucet'],
  ['polkadex', '/#/help'],
] as const)('%s: %s is left alone (hash links unchanged, unknown paths keep the not-found behaviour)', async (network, at) => {
  const r = await boot(network, at);
  expect(r.url).toBe(at);
  expect(r.replace).not.toHaveBeenCalled();
  expect(mocks.seen).toEqual([at]);
});
