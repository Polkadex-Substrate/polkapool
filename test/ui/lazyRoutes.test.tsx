// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { pageLoaders, type PageModule } from '../../src/ui/pageLoaders.ts';
import { DeferredPage } from '../../src/ui/DeferredPage.tsx';
import { pageReload } from '../../src/ui/reload.tsx';
import { t } from '../../src/copy/en.ts';
import { fakeSession, flush, manualTimers, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

const pages = ['pool', 'activity', 'status', 'help'] as const;
const title = (page: typeof pages[number]) => t(`nav.${page}`);
const loading = (page: typeof pages[number]) => `Loading ${title(page)}...`;
const failed = (page: typeof pages[number]) => `We could not load ${title(page)}. Check your connection and try again. If the site was updated, reload the page.`;
const routers: Array<ReturnType<typeof createMemoryRouter>> = [];
afterEach(() => { cleanup(); routers.splice(0).forEach((r) => r.dispose()); vi.restoreAllMocks(); });

function deferred() {
  let resolve!: (module: PageModule) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<PageModule>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount(path: string, storage: ReturnType<typeof memoryStorage> | null = memoryStorage()) {
  const f = fakeSession(), timers = manualTimers();
  const build = { version: 'm15', commit: 'abc1234', network: TESTNET.id };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build, configOk: true, pathGateway: false,
    factories: { connect: async () => f.session, loadHash: () => new Promise(() => {}), win: {}, storage,
      ...timers, now: () => 1000, random: () => 0.5, randomId: () => 'test' } }), { initialEntries: [path] });
  routers.push(router);
  const view = render(<RouterProvider router={router} />);
  return { router, f, view };
}

test('Swap and unknown routes request none of the four secondary pages', async () => {
  const loads = pages.map((p) => vi.spyOn(pageLoaders, p));
  const m = mount('/');
  await act(async () => { await flush(); await m.router.navigate('/missing'); });
  expect(screen.getByRole('heading', { name: t('shell.notFound') })).toBeTruthy();
  loads.forEach((load) => expect(load).not.toHaveBeenCalled());
});

test.each([true, false])('Activity is usable before wallet initialization, with storage available: %s', async (available) => {
  mount('/activity', available ? memoryStorage() : null);
  expect(await screen.findByRole('heading', { name: t('activity.connectTitle') })).toBeTruthy();
  expect(screen.getByText(t('activity.localOnly'))).toBeTruthy();
  expect(!!screen.queryByText(t('activity.save.local.blocked'))).toBe(!available);
  expect((screen.getByRole('button', { name: t('activity.export') }) as HTMLButtonElement).disabled).toBe(true);
});

test.each(pages)('a direct /%s link loads only that page and keeps the shell available', async (page) => {
  const d = deferred();
  const loads = pages.map((p) => vi.spyOn(pageLoaders, p).mockReturnValue(d.promise));
  const m = mount(`/${page}`);
  await act(async () => { await flush(); });
  expect(screen.getByRole('status', { name: loading(page) })).toBeTruthy();
  expect(screen.getByRole('banner')).toBeTruthy();
  expect(within(screen.getByRole('contentinfo')).getByRole('link').getAttribute('href')).toBe('https://explorer.polkadex.ee/');
  loads.forEach((load, i) => expect(load).toHaveBeenCalledTimes(pages[i] === page ? 1 : 0));
  await act(async () => { d.resolve({ default: ({ net, build }) => <h1>{`${net.label}: ${build.version}`}</h1> }); });
  expect(screen.getByRole('heading', { name: 'Polkadex testnet: m15' })).toBeTruthy();
  expect(screen.queryByRole('status', { name: loading(page) })).toBeNull();
  expect(m.f.sent).toHaveLength(0);
});

test.each(pages)('/%s download failure offers an explicit retry and page reload', async (page) => {
  const d = deferred(), load = vi.spyOn(pageLoaders, page).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(d.promise);
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  const m = mount(`/${page}`), user = userEvent.setup();
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', failed(page));
  await user.click(screen.getByRole('button', { name: t('move.reloadPage') }));
  expect(reload).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: t('move.retryLoad') }));
  expect(screen.getByRole('status', { name: loading(page) })).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('move.retryLoad') })).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => { d.resolve({ default: () => <h1>Recovered page</h1> }); });
  expect(screen.getByRole('heading', { name: 'Recovered page' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(m.f.sent).toHaveLength(0);
});

test.each(['resolve', 'reject'] as const)('leaving a pending page before it %ss never replaces the destination', async (outcome) => {
  const d = deferred(), load = vi.spyOn(pageLoaders, 'help').mockReturnValue(d.promise);
  const m = mount('/help');
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  await act(async () => { await m.router.navigate('/'); });
  await act(async () => { if (outcome === 'resolve') d.resolve({ default: () => <h1>Late help</h1> }); else d.reject(new Error('offline')); });
  expect(screen.getByRole('heading', { name: t('nav.swap') })).toBeTruthy();
  expect(screen.queryByText('Late help')).toBeNull();
  expect(screen.queryByText(failed('help'))).toBeNull();
});

test('switching between unloaded pages cannot show the earlier result on the new route', async () => {
  const pool = deferred(), help = deferred();
  vi.spyOn(pageLoaders, 'pool').mockReturnValue(pool.promise);
  vi.spyOn(pageLoaders, 'help').mockReturnValue(help.promise);
  const m = mount('/pool');
  await act(async () => { await m.router.navigate('/help'); pool.resolve({ default: () => <h1>Old pool</h1> }); });
  expect(screen.getByRole('status', { name: loading('help') })).toBeTruthy();
  expect(screen.queryByText('Old pool')).toBeNull();
  await act(async () => { help.resolve({ default: () => <h1>Current help</h1> }); });
  expect(screen.getByRole('heading', { name: 'Current help' })).toBeTruthy();
});

test('a pending page does not restart services or discard the swap draft', async () => {
  const load = vi.spyOn(pageLoaders, 'help').mockReturnValue(new Promise(() => {}));
  const m = mountApp(); routers.push(m.router); await settle(m);
  const swap = m.services().swap!, wallet = m.services().wallet;
  act(() => { swap.setText('12.5'); });
  await act(async () => { await m.router.navigate('/help'); });
  expect(load).toHaveBeenCalledOnce();
  await userEvent.setup().click(within(screen.getByRole('navigation', { name: t('nav.main') })).getByRole('link', { name: t('nav.swap') }));
  expect(m.services().swap).toBe(swap); expect(m.services().wallet).toBe(wallet);
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('12.5');
  expect(m.f.sent).toHaveLength(0);
});

test('a swap can finalize while another page downloads; returning retains its result without sending again', async () => {
  vi.spyOn(pageLoaders, 'help').mockReturnValue(new Promise(() => {}));
  const m = mountApp(); routers.push(m.router); await settle(m);
  const wallet = m.services().wallet!, swap = m.services().swap!;
  await act(async () => { await wallet.connect('polkadot-js'); await flush(); });
  await act(async () => { swap.setText('10'); m.timers.runAll(); await flush(); swap.openReview(); await swap.confirm(); });
  expect(m.f.sent).toHaveLength(1);
  const h = m.f.sent[0]!.h;
  await act(async () => { h.onSentBlock?.(10); h.onTxHash?.(TX_HASH); h.emit({ type: 'pool', status: 'Ready' }); });
  await act(async () => { await m.router.navigate('/help'); });
  expect(screen.getByRole('status', { name: loading('help') })).toBeTruthy();
  await act(async () => { h.emit({ type: 'finalized', blockHash: TX_HASH, outcome: { ok: true } }); await m.router.navigate('/'); });
  expect(screen.getByText(t('tx.done'))).toBeTruthy();
  expect(m.services().swap).toBe(swap);
  expect(m.services().wallet).toBe(wallet);
  expect(m.f.sent).toHaveLength(1);
  expect(m.services().activity.getSnapshot().some((r) => r.state === 'finalized')).toBe(true);
});

test.each(['resolve', 'reject'] as const)('unmounting the app before a page %ss contains its late result', async (outcome) => {
  const d = deferred(), load = vi.spyOn(pageLoaders, 'pool').mockReturnValue(d.promise);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const m = mount('/pool');
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  m.view.unmount();
  await act(async () => { if (outcome === 'resolve') d.resolve({ default: () => <h1>Late pool</h1> }); else d.reject(new Error('offline')); });
  expect(screen.queryByText('Late pool')).toBeNull();
  expect(errors).not.toHaveBeenCalled();
});

for (const outcome of ['resolve', 'reject'] as const) {
  test.each(pages)(`retrying /%s keeps keyboard focus in main when the download ${outcome}s`, async (page) => {
    const d = deferred();
    vi.spyOn(pageLoaders, page).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(d.promise);
    const m = mount(`/${page}`), user = userEvent.setup();
    const retry = await screen.findByRole('button', { name: t('move.retryLoad') });
    retry.focus(); await user.keyboard('{Enter}');
    const main = screen.getByRole('main');
    expect(document.activeElement).toBe(main);
    expect(screen.getByRole('status', { name: loading(page) })).toBeTruthy();
    await act(async () => {
      if (outcome === 'resolve') d.resolve({ default: () => <h1>Recovered page</h1> });
      else d.reject(new Error('still offline'));
    });
    expect(document.activeElement).toBe(main);
    // The next Tab enters the recovered content or its recovery actions.
    if (outcome === 'reject') {
      await user.tab(); expect(document.activeElement).toBe(screen.getByRole('button', { name: t('move.retryLoad') }));
    }
    expect(m.f.sent).toHaveLength(0);
  });
}

test.each(['resolve', 'reject'] as const)('a retry that later %ss does not reclaim focus from the navigation', async (outcome) => {
  const d = deferred();
  vi.spyOn(pageLoaders, 'help').mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(d.promise);
  mount('/help'); const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: t('move.retryLoad') }));
  const link = within(screen.getByRole('navigation', { name: t('nav.main') })).getByRole('link', { name: t('nav.swap') });
  link.focus();
  await act(async () => {
    if (outcome === 'resolve') d.resolve({ default: () => <h1>Recovered page</h1> });
    else d.reject(new Error('still offline'));
  });
  expect(document.activeElement).toBe(link);
});

test('programmatic retry does not move focus away from another control', async () => {
  vi.spyOn(pageLoaders, 'help').mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise(() => {}));
  mount('/help'); const retry = await screen.findByRole('button', { name: t('move.retryLoad') });
  const link = within(screen.getByRole('navigation', { name: t('nav.main') })).getByRole('link', { name: t('nav.swap') });
  link.focus(); act(() => { retry.click(); });
  expect(document.activeElement).toBe(link);
});

test('retry remains usable when rendered without the application main landmark', async () => {
  const d = deferred();
  vi.spyOn(pageLoaders, 'help').mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(d.promise);
  render(<DeferredPage page="help" net={TESTNET} build={{ version: 'test', commit: 'abc', network: TESTNET.id }} />);
  await userEvent.setup().click(await screen.findByRole('button', { name: t('move.retryLoad') }));
  expect(screen.getByRole('status', { name: loading('help') })).toBeTruthy();
  await act(async () => { d.resolve({ default: () => <h1>Recovered page</h1> }); });
  expect(screen.getByRole('heading', { name: 'Recovered page' })).toBeTruthy();
});
