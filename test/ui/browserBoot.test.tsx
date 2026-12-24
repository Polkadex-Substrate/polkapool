// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { TESTNET } from '../../src/config/networks.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { browserStorage } from '../../src/features/activity/store.ts';

const mocks = vi.hoisted(() => ({ connect: vi.fn(), deps: vi.fn((log: (s: string) => void) => { log('connecting'); return { mocked: true }; }), session: vi.fn((client) => ({ client })), render: vi.fn(), validate: vi.fn(() => ({ ok: true, problems: [] as string[] })), preview: vi.fn(() => [] as string[]) }));
vi.mock('../../src/chain/client.ts', () => ({ connectPolkadex: mocks.connect, browserDeps: mocks.deps }));
vi.mock('../../src/chain/swapSession.ts', () => ({ createChainSession: mocks.session, browserSessionDeps: () => ({}) }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: mocks.render }) }));
vi.mock('../../src/App.tsx', () => ({ App: () => null }));
vi.mock('../../src/config/validate.ts', () => ({ validateNetwork: mocks.validate, previewProblems: mocks.preview }));
// Each test owns its storage; restoring host globals must not read host storage.
beforeEach(() => { vi.stubGlobal('localStorage', new Storage()); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.innerHTML = ''; });
test('browser factories expose deterministic dependencies and retain connection failures', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {}); const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.useFakeTimers(); const f = browserFactories(), callback = vi.fn();
  const cancelled = f.setTimeout(callback, 10); f.clearTimeout(cancelled); f.setTimeout(callback, 10); vi.advanceTimersByTime(10); expect(callback).toHaveBeenCalledOnce();
  expect(f.now()).toBe(Date.now()); const m0 = f.mono!(); expect(m0).toBeLessThan(Date.now() / 10); expect(f.mono!()).toBeGreaterThanOrEqual(m0); expect(f.random()).toBeGreaterThanOrEqual(0); expect(f.randomId()).toMatch(/^[a-f0-9]{32}$/); expect(f.win).toBe(window);
  const hash = await f.loadHash(); expect(hash(new Uint8Array([1]))).toHaveLength(64);
  const client = { api: 'fake' }; mocks.connect.mockResolvedValueOnce(client);
  expect(await f.connect(TESTNET)).toEqual({ client }); expect(mocks.deps).toHaveBeenCalled();
  const failure = new Error('unreachable'); mocks.connect.mockRejectedValueOnce(failure);
  await expect(f.connect(TESTNET)).rejects.toBe(failure); expect(errors).toHaveBeenCalledWith('[polkapool] connection startup failed', failure);
  vi.stubGlobal('window', undefined); expect(browserFactories().win).toBeNull();
});
test('privacy modes that prohibit reading localStorage are supported', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
  try { expect(browserStorage()).toBeNull(); } finally { Object.defineProperty(globalThis, 'localStorage', descriptor); }
});
test('boot logs the build, validates configuration, and renders only when a root exists', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {}); const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [root, ok] of [[true, true], [true, false], [false, true]] as const) {
    vi.resetModules(); mocks.render.mockClear(); mocks.validate.mockReturnValue({ ok, problems: ok ? [] : ['invalid network'] });
    vi.stubGlobal('__APP_VERSION__', 'test'); vi.stubGlobal('__APP_COMMIT__', 'abc'); vi.stubGlobal('__NETWORK_ID__', 'polkadex-testnet'); vi.stubGlobal('__POLKADEX_RPC_URL__', ''); vi.stubGlobal('__MAINNET_PREVIEW__', false);
    document.body.innerHTML = root ? '<div id="root"></div>' : '';
    await import('../../src/main.tsx');
    expect(mocks.render).toHaveBeenCalledTimes(root ? 1 : 0);
    if (root) expect(mocks.render.mock.calls[0]![0].props.children.props.configOk).toBe(ok);
  }
  expect(errors).toHaveBeenCalledWith('[polkapool] config problems, app blocked:', 'invalid network');
});
test('a mainnet preview build is look only, whatever the config says, and blocked when the config could trade', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {}); const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [ok, problems] of [[true, []], [false, []], [false, ['features.swap is on']]] as const) {
    vi.resetModules(); mocks.render.mockClear(); mocks.validate.mockReturnValue({ ok, problems: ok ? [] : ['required value is null'] }); mocks.preview.mockReturnValue([...problems]);
    for (const [key, value] of Object.entries({ __APP_VERSION__: 'test', __APP_COMMIT__: 'abc', __NETWORK_ID__: 'polkadex', __POLKADEX_RPC_URL__: '', __MAINNET_PREVIEW__: true })) vi.stubGlobal(key, value);
    document.body.innerHTML = '<div id="root"></div>'; await import('../../src/main.tsx');
    const props = mocks.render.mock.calls[0]![0].props.children.props;
    expect(props.configOk).toBe(false);
    expect(props.lookOnly).toBe(problems.length === 0);
  }
  expect(errors).toHaveBeenCalledWith('[polkapool] config problems, app blocked:', 'features.swap is on');
});
test('boot refuses a frame whose top property throws', async () => {
  vi.resetModules(); vi.spyOn(console, 'log').mockImplementation(() => {}); mocks.validate.mockReturnValue({ ok: true, problems: [] });
  for (const [key, value] of Object.entries({ __APP_VERSION__: 'test', __APP_COMMIT__: 'abc', __NETWORK_ID__: 'polkadex-testnet', __POLKADEX_RPC_URL__: '', __MAINNET_PREVIEW__: false })) vi.stubGlobal(key, value);
  const real = window; vi.stubGlobal('window', { self: real, get top() { throw new Error('cross origin'); }, location: { pathname: '/' } });
  document.body.innerHTML = '<div id="root"></div>'; mocks.render.mockClear(); await import('../../src/main.tsx');
  expect(mocks.render.mock.calls[0]![0].props.children.props.framed).toBe(true);
});

// Reproduce environments where the original host storage is unavailable.
// The suite teardown must not touch that host object after restoring globals.
describe.each(['missing', 'denied'])('host localStorage is %s', (mode) => {
  let original: PropertyDescriptor | undefined;
  beforeAll(() => {
    original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true,
      get() { if (mode === 'denied') throw new Error('denied'); return undefined; } });
  });
  afterAll(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  test('restoring globals leaves unavailable storage safe for boot and teardown', () => {
    vi.unstubAllGlobals();
    expect(browserStorage()).toBeNull();
  });
});
