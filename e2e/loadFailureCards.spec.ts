// #225. A failed app import still leaves a readable title and keyboard recovery.
import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';
import { failWalletChunk } from './support/walletChunk.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

for (const [card, title, failure] of [
  ['swap', 'nav.swap', 'wallet'],
  ['pool', 'nav.pool', 'wallet'],
  ['other', 'move.title', 'wallet'],
  ['swap', 'nav.swap', 'session'],
  ['pool', 'nav.pool', 'session'],
] as const) for (const scale of [1, 2]) {
  test(`${card} after a ${failure} load failure at ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    if (failure === 'wallet') await failWalletChunk(page);
    else await page.route(/\/assets\/swapSession-[^/]+\.js$/, route => route.abort('failed'));
    await page.goto(card === 'pool' ? '/pool' : '/');
    if (card === 'other') {
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).press('Enter');
    }

    const heading = page.getByRole('heading', { name: COPY[title], level: 1, exact: true });
    const message = COPY[failure === 'wallet' ? 'conn.appPartLoadFailed' : 'conn.sessionLoadFailed'];
    const retry = page.getByRole('button', { name: COPY['move.retryLoad'], exact: true });
    await expect(heading).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(page.getByRole('button', { name: COPY['move.reloadPage'], exact: true })).toBeVisible();
    await expect(retry).toBeEnabled();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await info.attach(`failure-${card}-${failure}-${width}-${scale}x.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
      expect.soft(await heading.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await retry.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page.getByRole('alert')).toHaveText(message);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}
