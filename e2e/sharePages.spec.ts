// Share addresses (issue #187, DECISIONS 280): each tab's own address serves the app with that tab's link
// preview and image, and opens that tab; the root keeps the Swap preview and hash routes work as before.
// vite preview answers /pool with pool.html, as Cloudflare does (html_handling auto-trailing-slash).
import { COPY } from '../src/copy/en.ts';
import { TESTNET } from '../src/config/networks.ts';
import { PAGES, pagesOf, previewTags } from '../src/config/pages.ts';
import { E2E_PORT } from './support/constants.ts';
import { cspViolations, expect, test } from './support/fixtures.ts';

const BASE = `http://127.0.0.1:${E2E_PORT}`;

test.describe('share addresses', () => {
  for (const name of pagesOf(TESTNET)) {
    const { route, name: heading } = PAGES[name];
    test(`/${name} serves its own link preview and image, and opens #${route}`, async ({ page, request, watch }) => {
      expect(await (await request.get(`/${name}`)).text()).toContain(previewTags(TESTNET, name));
      const image = await request.get(`/previews/${name}.png`);
      expect(image.status()).toBe(200);
      expect(image.headers()['content-type']).toBe('image/png');
      await page.goto(`/${name}`);
      await expect(page.getByRole('heading', { level: 1, name: COPY[heading] })).toBeVisible();
      await expect(page).toHaveURL(`${BASE}/#${route}`);
      expect(await cspViolations(page)).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
    });
  }

  test('the root keeps the Swap preview, and a hash route given with a share address wins', async ({ page, request }) => {
    expect(await (await request.get('/')).text()).toContain(previewTags(TESTNET, 'swap', true));
    await page.goto('/pool#/help');
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.help'] })).toBeVisible();
    await expect(page).toHaveURL(`${BASE}/pool#/help`);
  });
});
