// @vitest-environment happy-dom
// The chain session is its own lazy chunk, loaded beside the client
// (DECISIONS 137). When that chunk cannot load (a stale tab after a deploy, or
// a dropped request) after the client has connected: the connected client is
// closed, not left holding a socket, and the page offers Reload page next to
// Try again, as it does for every other lazy chunk, instead of the offline
// view that retries a request the browser has cached as failed.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { pageReload } from '../../src/ui/reload.tsx';
import { SessionLoadError } from '../../src/chain/sessionLoadError.ts';
import { flush } from '../helpers/fakeSession.ts';

const mocks = vi.hoisted(() => ({ connect: vi.fn(), chunk: vi.fn() }));
vi.mock('../../src/chain/client.ts', () => ({ connectPolkadex: mocks.connect, browserDeps: () => ({}) }));
vi.mock('../../src/chain/swapSession.ts', () => { mocks.chunk(); throw new Error('Failed to fetch dynamically imported module: /assets/swapSession-old.js'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); mocks.connect.mockReset(); });

function mount(path: string) {
  const f = browserFactories();
  f.loadRelease = async () => null;
  f.loadStatus = async () => { throw new Error('offline'); };
  const routes = appRoutes({ net: TESTNET, build: { version: 'test', commit: 'abc', network: 'polkadex-testnet' }, pathGateway: false, configOk: true, factories: f });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}
const client = () => ({ close: vi.fn(async () => {}) });

test('a session chunk that fails after the client connected closes that client', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const c = client(); mocks.connect.mockResolvedValue(c);
  mount('/');
  await act(async () => { await flush(); await flush(); });
  expect(c.close).toHaveBeenCalledOnce();
});

test.each([['/', 'nav.swap'], ['/pool', 'nav.pool']])('on %s a failed session chunk offers Reload page and Try again, not the offline view', async (path) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  mocks.connect.mockResolvedValue(client());
  mount(path);
  await act(async () => { await flush(); await flush(); });
  expect(await screen.findByText(t('conn.sessionLoadFailed'))).toBeTruthy();
  expect(screen.queryByText(t('conn.offline'))).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.reloadPage') }));
  expect(reload).toHaveBeenCalledOnce();
});

test.each(['/', '/pool'])('Try again on %s retains main focus while dialing again', async (path) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.connect.mockResolvedValue(client());
  mount(path);
  await act(async () => { await flush(); await flush(); });
  const dials = mocks.connect.mock.calls.length;
  const user = userEvent.setup();
  (await screen.findByRole('button', { name: t('move.retryLoad') })).focus();
  await user.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.getByRole('main'));
  await act(async () => { await flush(); await flush(); });
  expect(mocks.connect.mock.calls.length).toBeGreaterThan(dials);
  expect(document.activeElement).toBe(screen.getByRole('main'));
});

test('a client that cannot close after a failed session chunk does not hide the load failure', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const close = vi.fn().mockRejectedValue(new Error('already closed'));
  mocks.connect.mockResolvedValue({ close });
  mount('/');
  await act(async () => { await flush(); await flush(); });
  expect(close).toHaveBeenCalledOnce();
  expect(await screen.findByText(t('conn.sessionLoadFailed'))).toBeTruthy();
});

test('the load error keeps the browser message, or says plainly when there is none', () => {
  expect(new SessionLoadError(new Error('Failed to fetch')).message).toBe('Failed to fetch');
  expect(new SessionLoadError('x').message).toBe('the chain session could not be loaded');
  expect(new SessionLoadError('x').name).toBe('SessionLoadError');
});

test('Status does not promise an automatic retry for a failed session import', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.connect.mockResolvedValue(client());
  mount('/status');
  await act(async () => { await flush(); await flush(); });
  expect((await screen.findByText(t('status.row.connection'))).nextElementSibling?.textContent).toBe(t('network.connection.offline'));
  expect(screen.getByText('The swap engine could not load. Reload the page.')).toBeTruthy();
  expect(screen.queryByText(t('status.error.unreachable'))).toBeNull();
  expect(screen.queryByText(t('conn.offline'))).toBeNull();
});
