// Share addresses for the tabs (issue #187, DECISIONS 285). The production build has one static page per tab
// (dist/pool.html, served at /pool; `vite preview` serves it there as Cloudflare does) with that tab's link
// preview in its head and the same app bundle as index.html. On start the app replaces /pool with /#/pool
// through history.replaceState: no reload, no inline script.
import { COPY, t } from '../src/copy/en.ts';
import { cspViolations, expect, test } from './support/fixtures.ts';

const APP = t('app.titleTestnet', { app: COPY['app.name'] });
const TABS = [
  { path: '/swap', hash: '#/', heading: COPY['nav.swap'], page: COPY['nav.swap'] },
  { path: '/pool', hash: '#/pool', heading: COPY['nav.pool'], page: COPY['nav.pool'] },
  { path: '/activity', hash: '#/activity', heading: COPY['nav.activity'], page: COPY['nav.activity'] },
  { path: '/status', hash: '#/status', heading: COPY['nav.status'], page: COPY['nav.status'] },
  { path: '/help', hash: '#/help', heading: COPY['nav.help'], page: COPY['nav.help'] },
] as const;

const scripts = (html: string) => [...html.matchAll(/<script[^>]*>/g)].map((m) => m[0]);

for (const tab of TABS) {
  test(`opening the share address ${tab.path} loads the app on ${tab.hash}, in place`, async ({ page, request, watch }) => {
    const served = await (await request.get(tab.path)).text();
    const index = await (await request.get('/')).text();
    expect(scripts(served)).toEqual(scripts(index));
    expect(served).toContain(`<meta property="og:title" content="${tab.page} | ${APP}" />`);
    let documents = 0;
    page.on('request', (r) => { if (r.resourceType() === 'document') documents += 1; });
    await page.goto(tab.path);
    await expect(page.getByRole('heading', { level: 1, name: tab.heading })).toBeVisible();
    const url = new URL(page.url());
    expect(`${url.pathname}${url.hash}`).toBe(`/${tab.hash}`);
    expect(documents).toBe(1);
    expect(await cspViolations(page)).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}

test('the testnet faucet share address opens the faucet page', async ({ page }) => {
  await page.goto('/faucet');
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.faucet'] })).toBeVisible();
  const url = new URL(page.url());
  expect(`${url.pathname}${url.hash}`).toBe('/#/faucet');
});

test('a hash link on a share address keeps its own route', async ({ page }) => {
  await page.goto('/pool#/activity');
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.activity'] })).toBeVisible();
  const url = new URL(page.url());
  expect(`${url.pathname}${url.hash}`).toBe('/pool#/activity');
});

test('existing hash links are unchanged', async ({ page }) => {
  await page.goto('/#/status');
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.status'] })).toBeVisible();
  const url = new URL(page.url());
  expect(`${url.pathname}${url.hash}`).toBe('/#/status');
});

// On Cloudflare an unknown path is a 404 from the not-found Worker; `vite preview` answers it with index.html
// instead. Either way the app must not turn it into a tab.
test('an unknown path is not rewritten into a tab', async ({ page }) => {
  await page.goto('/pools');
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.swap'] })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/pools');
});
