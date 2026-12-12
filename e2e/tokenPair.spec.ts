import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { enlarge } from './support/enlarge.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { test } from './support/flowFixtures.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`paused pairs explain the unavailable step at ${width}px and ${scale}x text`, async ({ page, statusHost, wallet, node, watch }, info) => {
    statusHost.scenario = 'halt';
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const group = page.getByText(COPY['route.group'], { exact: true });
    await group.focus(); await page.keyboard.press('Enter');
    for (const name of [COPY['route.buy'], COPY['route.sell']]) {
      const button = page.getByRole('button', { name, exact: true });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAccessibleDescription(/Transfers in this direction are unavailable/);
    }
    await page.keyboard.press('Tab');
    const status = page.getByRole('link', { name: COPY['move.statusLink'] });
    await expect(status).toBeFocused();
    await expect(status).toHaveAttribute('href', '#/status');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Sticky elements can obscure a full-page capture after Tab scrolls.
    await page.evaluate(() => document.fonts.ready);
    expect(await status.evaluate(link => [...link.getClientRects()].every(r =>
      link.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))))).toBe(true);
    await info.attach('status-focus.png', { body: await page.screenshot(), contentType: 'image/png' });
    const reasons = page.locator('.guided-routes p');
    await expect(reasons).toHaveCount(2);
    for (const [index, reason] of (await reasons.all()).entries()) {
      await reason.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(reason);
      await info.attach(`paused-pair-${index}.png`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}
