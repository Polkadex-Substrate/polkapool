import { expect, type Page } from '@playwright/test';
import { TESTNET } from '../../src/config/networks.ts';
import { E2E_PORT } from './constants.ts';

// Only the URL is official. Serve the built page and its assets from the
// local preview. The existing status and report routes remain fully mocked.
export async function openOfficial(page: Page, hash: string, heading: string, k = 1, scaleRoot = false): Promise<void> {
  await page.route(TESTNET.siteUrl + '**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/status.json' || url.pathname === '/api/feedback') return route.fallback();
    if (route.request().method() !== 'GET') return route.abort();
    const response = await page.request.get(`http://127.0.0.1:${E2E_PORT}${url.pathname}${url.search}`, { maxRedirects: 0 });
    if (k === 1 || !url.pathname.endsWith('.css')) return route.fulfill({ response });
    const css = await response.text();
    await route.fulfill({ response, body: css.replace(/font-size:\s*([\d.]+)px/g, (_, px: string) => `font-size: ${Number(px) * k}px`)
      + (scaleRoot ? `html { font-size: ${k * 100}% }` : '') });
  });
  await page.goto(TESTNET.siteUrl + '#' + hash);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}
