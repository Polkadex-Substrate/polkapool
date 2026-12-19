import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { cspViolations, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';

for (const [width, scale] of [[320, 1], [320, 2], [1280, 1], [1280, 2]] as const) {
  test(`Help explains the measured testnet times at ${width}px with ${scale}x text`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (scale === 2) await enlarge(page, 2, false, true);
    await open(page, '/help', COPY['nav.help']);
    for (const key of ['help.q.times', 'help.q.noDeadline'] as const) {
      const summary = page.getByText(COPY[key], { exact: true });
      await summary.focus();
      await page.keyboard.press('Enter');
      const answer = page.locator('details').filter({ has: summary });
      await expect(answer.getByText(/we tested 10 moves each way with tUSDT/)).toBeVisible();
      await expect(answer).toContainText('19 to 23 minutes');
      await expect(answer).toContainText('16 to 19 minutes');
      await expect(answer).toContainText('3 to 5 minutes');
      if (key === 'help.q.noDeadline') await expect(answer).toContainText('Do not send again.');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`${key}-${width}-${scale}x.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
      await page.keyboard.press('Enter');
      await expect(answer).not.toHaveAttribute('open', '');
    }
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}
