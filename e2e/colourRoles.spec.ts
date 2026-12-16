// Same viewports and synthetic data on both sides of #255. Reuse the
// official-origin local preview so Feedback shows its actual form.
import { COPY } from '../src/copy/en.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { openOfficial } from './support/officialPreview.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';

for (const [view, path, heading] of [
  ['Swap', '/', 'nav.swap'], ['Pool', '/pool', 'nav.pool'], ['Move', '/', 'nav.swap'],
  ['Activity', '/activity', 'nav.activity'], ['Faucet', '/faucet', 'nav.faucet'], ['Feedback', '/feedback', 'nav.feedback'],
] as const) {
  test(`colour roles, ${view}`, async ({ page, watch }, info) => {
    if (view === 'Feedback') {
      await openOfficial(page, path, COPY[heading]);
      await expect(page.locator('.feedback-form')).toBeVisible();
    } else await open(page, path, COPY[heading]);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    if (view === 'Move') {
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
      await expect(page.locator('.move-card')).toBeVisible();
    }
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // A full-page capture draws fixed and sticky parts at the current scroll offset. Start each
      // capture from the top so the hidden skip link and the sticky bar stay where a reader sees them.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      if (view === 'Move') await expectUncovered(page.locator('.move-tabs [aria-pressed="true"]'));
      await info.attach(`${view}-${width}.png`, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
      if (view === 'Pool' && width === 320) {
        // A full-page capture keeps the sticky action at its original viewport position.
        await page.locator('.pool-forms .panels').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(page.locator('#pool-add-PDEX'));
        await expectUncovered(page.locator('#pool-add-USDT'));
        await info.attach('Pool-320-amounts.png', { body: await page.screenshot(), contentType: 'image/png' });
      }
    }
    expect(watch.pageErrors).toEqual([]);
  });
}
