// @vitest-environment happy-dom
// UI-12: the tab title, the focus and the scroll position follow in-app route changes. First load only sets the title.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { sharePage, shareTabs } from '../../src/ui/shareLinks.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { pageLoaders, type PageModule } from '../../src/ui/pageLoaders.ts';
import { flush } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const app = t('app.titleTestnet', { app: t('app.name') });
const title = (page: string) => t('page.title', { page, app });
const nav = () => screen.getByRole('navigation', { name: t('nav.main') });
const pageH1 = () => document.querySelector('main h1') as HTMLElement;
async function settled(m: ReturnType<typeof mountApp>) { await settle(m); await act(async () => { await flush(); }); }

test('first load sets the title and does not move focus', async () => {
  const m = mountApp(); await settled(m);
  expect(document.title).toBe('Swap | Polkapool (test network)'); expect(document.title).toBe(title(t('nav.swap')));
  expect(document.activeElement).toBe(document.body);
});

test('first load straight onto a deferred page sets the title, and does not move focus when the page arrives', async () => {
  const m = mountApp({ path: '/status' }); await settled(m);
  await screen.findByRole('heading', { level: 1, name: t('nav.status') });
  expect(document.title).toBe(title(t('nav.status'))); expect(document.activeElement).toBe(document.body);
});

test.each([['Pool', 'nav.pool'], ['Activity', 'nav.activity'], ['Status', 'nav.status'], ['Help', 'nav.help']] as const)('the %s nav link sets the title and lands focus on the page heading', async (name, key) => {
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  await user.click(within(nav()).getByRole('link', { name })); await settled(m);
  await screen.findByRole('heading', { level: 1, name: t(key) });
  expect(document.title).toBe(title(t(key)));
  await vi.waitFor(() => expect(document.activeElement).toBe(pageH1()));
  expect(pageH1().textContent).toBe(t(key)); expect(pageH1().getAttribute('tabindex')).toBe('-1'); expect(scroll).toHaveBeenCalledWith(0, 0);
  // Going back to Swap: the Swap heading takes focus.
  await user.click(within(nav()).getByRole('link', { name: t('nav.swap') })); await settled(m);
  expect(document.title).toBe(title(t('nav.swap'))); expect(document.activeElement).toBe(pageH1());
});

test('the brand link and browser back also move focus; the same route clicked again does nothing', async () => {
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  await user.click(within(nav()).getByRole('link', { name: t('nav.status') })); await settled(m);
  await vi.waitFor(() => expect(document.activeElement).toBe(pageH1()));
  const link = within(nav()).getByRole('link', { name: t('nav.status') });
  await user.click(link); await settled(m);
  expect(document.activeElement).toBe(link); expect(document.activeElement).not.toBe(pageH1());
  const home = screen.getByRole('link', { name: t('app.name') });
  expect([...home.querySelectorAll('.brand-name span')].map((e) => [e.className, e.textContent])).toEqual([['brand-first', 'Polka']]);
  await user.click(home); await settled(m);
  expect(document.title).toBe(title(t('nav.swap'))); expect(document.activeElement).toBe(pageH1());
  await act(async () => { await m.router.navigate(-1); }); await settled(m);
  expect(document.title).toBe(title(t('nav.status')));
});

test('an unknown route is Page not found, in the title and the heading', async () => {
  const m = mountApp(); await settled(m);
  await act(async () => { await m.router.navigate('/nope'); }); await settled(m);
  expect(document.title).toBe('Page not found | Polkapool (test network)'); expect(document.title).toBe(title(t('page.notFoundTitle')));
  expect(document.activeElement).toBe(pageH1());
});

test('on a main network the title carries the app name only', async () => {
  const m = mountApp({ net: MAINNET }); await settled(m);
  expect(document.title).toBe('Swap | Polkapool'); expect(document.title).toBe(t('page.title', { page: t('nav.swap'), app: t('app.name') }));
});

test('a direct faucet URL on the main network has the not-found title', async () => {
  expect(shareTabs(MAINNET)).not.toContain('faucet');
  expect(shareTabs(MAINNET).map((tab) => sharePage(MAINNET, tab).title)).not.toContain('Get test tokens | Polkapool');
  const m = mountApp({ path: '/faucet', net: MAINNET }); await settled(m);
  expect(document.title).toBe(t('page.title', { page: t('page.notFoundTitle'), app: t('app.name') }));
});

// The CEO's copy calls of 11 Dec (DECISIONS 289): the faucet is Get test tokens everywhere in the app, as on its
// share card, and a tab's title is the title of its share page, so a shared link and the app show the same.
test('the faucet is Get test tokens in its footer link, its heading and the tab title', async () => {
  vi.spyOn(pageLoaders, 'faucet').mockImplementation(() => new Promise(() => {}));
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  await user.click(screen.getByRole('link', { name: 'Get test tokens' })); await settled(m);
  await screen.findByRole('heading', { level: 1, name: 'Get test tokens' });
  expect(document.title).toBe('Get test tokens | Polkapool (test network)');
  expect(document.body.textContent).not.toContain('Testnet faucet');
});

test.each(shareTabs(TESTNET))('the %s tab has the title of its share page', async (tab) => {
  vi.spyOn(pageLoaders, 'faucet').mockImplementation(() => new Promise(() => {}));
  const m = mountApp({ path: tab === 'swap' ? '/' : `/${tab}` }); await settled(m);
  expect(document.title).toBe(sharePage(TESTNET, tab).title);
});

test.each(shareTabs(MAINNET))('the mainnet %s tab has the title of its share page', async (tab) => {
  const m = mountApp({ net: MAINNET, path: tab === 'swap' ? '/' : `/${tab}` }); await settled(m);
  expect(document.title).toBe(sharePage(MAINNET, tab).title);
});

test('the Swap mode buttons are not routes: no title change and the pressed button keeps focus', async () => {
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  const across = screen.getByRole('button', { name: t('move.across') }); await user.click(across); await settled(m);
  expect(document.title).toBe(title(t('nav.swap'))); expect(document.activeElement).toBe(across);
});

test('a deferred page loading shows its heading with one status line and keeps focus on that heading; when loaded focus moves to the real heading', async () => {
  let release!: (m: PageModule) => void;
  const real = await pageLoaders.help();
  vi.spyOn(pageLoaders, 'help').mockImplementation(() => new Promise((r) => { release = r; }));
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  await user.click(within(nav()).getByRole('link', { name: t('nav.help') }));
  const placeholder = await screen.findByRole('heading', { level: 1, name: t('nav.help') });
  expect(document.title).toBe(title(t('nav.help'))); expect(document.activeElement).toBe(placeholder);
  expect(placeholder.closest('section')!.getAttribute('role')).toBeNull();
  expect(within(placeholder.closest('section') as HTMLElement).getByRole('status').textContent).toBe(t('page.loading', { page: t('nav.help') }));
  await act(async () => { release(real); await flush(); });
  const arrived = await screen.findByRole('heading', { level: 1, name: t('nav.help') });
  expect(arrived).not.toBe(placeholder); expect(document.activeElement).toBe(arrived);
});

test('if the person already moved on, the arrival of the page does not take focus back', async () => {
  let release!: (m: PageModule) => void;
  const real = await pageLoaders.help();
  vi.spyOn(pageLoaders, 'help').mockImplementation(() => new Promise((r) => { release = r; }));
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  await user.click(within(nav()).getByRole('link', { name: t('nav.help') }));
  await screen.findByRole('heading', { level: 1, name: t('nav.help') });
  const poolLink = within(nav()).getByRole('link', { name: t('nav.pool') }); poolLink.focus();
  await act(async () => { release(real); await flush(); });
  await screen.findByText(t('help.q.realApp'));
  expect(document.activeElement).toBe(poolLink);
});

test('a failed page keeps the title and the heading, shows the alert with the pair, and focus stays on the heading', async () => {
  vi.spyOn(pageLoaders, 'help').mockRejectedValue(new Error('chunk'));
  const m = mountApp(); await settled(m); const user = userEvent.setup();
  await user.click(within(nav()).getByRole('link', { name: t('nav.help') }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe(t('page.loadFailed', { page: t('nav.help') }));
  expect(document.title).toBe(title(t('nav.help'))); expect(document.activeElement).toBe(pageH1()); expect(pageH1().textContent).toBe(t('nav.help'));
  expect(screen.getByRole('button', { name: t('move.retryLoad') })).toBeTruthy(); expect(screen.getByRole('button', { name: t('move.reloadPage') })).toBeTruthy();
});
