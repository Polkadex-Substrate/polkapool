// #331: "Skip to main content" moves focus to the content and brings its start into view, clear of the top
// bar, from the top of the page and from further down. Other Networks is taller than the window. Where the
// bar is sticky (1280 and 768 px, taller at 768) the browser's own scroll on focus put the start under it.
// Where the bar scrolls with the page (a phone with large text, 400% zoom) that scroll was right and stays.
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';

for (const [width, height, text, bar] of [
  [1280, 800, 1, 'sticky'], [768, 800, 1, 'sticky'], [320, 568, 2, 'relative'], [320, 256, 1, 'relative'],
] as const) {
  test(`the skip link brings the first controls into view at ${width}x${height} with ${text * 100}% text`, async ({ page, watch }) => {
    if (text !== 1) await enlarge(page, text, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await expect(page.locator('.move-card')).toBeVisible();
    await page.setViewportSize({ width, height });
    await expect(page.locator('.topbar')).toHaveCSS('position', bar);
    const skip = page.getByRole('link', { name: COPY['shell.skipToContent'] });
    const modes = page.locator('.move-tabs button');
    await expect(modes).toHaveCount(2);

    for (const from of ['top', 'bottom'] as const) {
      await page.evaluate((end) => window.scrollTo({ top: end === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'instant' }), from);
      await skip.focus();
      await expect(skip).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.locator('#main-content')).toBeFocused();
      for (const i of [0, 1]) await expectUncovered(modes.nth(i));
      // The next Tab lands on a control the reader can see.
      await page.keyboard.press('Tab');
      await expectUncovered(page.locator('#main-content :focus'));
    }
    expect(watch.pageErrors).toEqual([]);
  });
}
