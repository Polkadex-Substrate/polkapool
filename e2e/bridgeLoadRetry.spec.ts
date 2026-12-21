import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { loadFixture } from './support/fakeChain.ts';
import { enlarge } from './support/enlarge.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

// Capabilities allow the tab to open; no wallet or transaction is requested.
test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

for (const width of [320, 1280]) for (const scale of [1, 2]) {
  test(`Other Networks load and keyboard recovery at ${width}px with ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 700 });
    if (scale > 1) await enlarge(page, scale, false, true);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/assets\/controller-[^/]+\.js$/, async route => {
      await pending;
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' });
    });
    await page.goto('/');
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    const heading = page.getByRole('heading', { name: COPY['move.across'], exact: true });
    const capture = async (state: 'loading' | 'error') => {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await info.attach(`networks-${state}-${width}-${scale}x.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
      // Keep both original screenshots even if the heading overflows in one state.
      expect.soft(await heading.evaluate(el => el.scrollWidth <= el.clientWidth), state).toBe(true);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), state).toBeLessThanOrEqual(width);
    };
    try {
      await expect(heading).toBeVisible();
      const loading = page.getByRole('status').filter({ hasText: COPY['move.loading'] });
      await expect(loading).toBeVisible();
      await capture('loading');
    } finally {
      release();
    }
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(COPY['move.loadFailed']);
    await expect(heading).toBeVisible();
    await expect(page.getByRole('button', { name: COPY['move.reloadPage'], exact: true })).toBeVisible();
    await capture('error');
    const retry = page.getByRole('button', { name: COPY['move.retryLoad'], exact: true });
    await retry.focus(); await page.keyboard.press('Enter');
    // Failed dynamic imports may remain cached. Recovery must remain navigable.
    await expect(page.getByRole('alert')).toHaveText(COPY['move.loadFailed']);
    await expect(page.getByRole('main')).toBeFocused();
    await page.keyboard.press('Tab');
    const local = page.getByRole('button', { name: COPY['move.local'], exact: true });
    await expect(local).toBeFocused(); await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: COPY['nav.swap'], exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}
