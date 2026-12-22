// #333: whatever takes focus while it moves up the page is fully in view below the sticky top bar, at every
// width where the bar is sticky: 69 px at 1024 px and up, 127 px from 640 to 900 px where it wraps to two rows.
// Shift+Tab up Other Networks from the bottom put a field at the top of the window, under the bar, and Enter on
// "Try again" after its code failed to load put the content start under the bar, as did the next Tab.
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { loadFixture } from './support/fakeChain.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

/** The focused element starts at or below the bottom of the sticky top bar, and is inside the window. */
async function expectBelowBar(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeInViewport();
  // The correction follows the browser's own focus scroll.
  await expect.poll(() => target.evaluate((el) => {
    const bar = document.querySelector('.topbar')!;
    return el.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
  }), { message: 'focus must land below the sticky top bar' }).toBeGreaterThanOrEqual(-0.5);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')!).position)).toBe('sticky');
}

for (const [width, height] of [[1280, 800], [768, 800], [1024, 600], [320, 900]] as const) {
  test(`Shift+Tab up Other Networks keeps each focused control below the top bar at ${width}x${height}`, async ({ page, watch }, info) => {
    if (width === 320) await enlarge(page, 2, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await expect(page.locator('.move-card')).toBeVisible();
    await page.setViewportSize({ width, height });
    await expect(page.locator('.topbar')).toHaveCSS('position', 'sticky');

    await page.getByRole('button', { name: 'Send to another address' }).click();
    // Start from the last control of the content, at the bottom of the page.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    const controls = page.locator('#main-content').locator('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]');
    await controls.last().focus();
    const focused = page.locator('#main-content :focus');
    const recipient = page.getByRole('textbox', { name: COPY['move.pasteRecipient'], exact: true });
    await expect(recipient).toBeVisible();
    let visitedRecipient = false;
    let scrolledUp = false;
    for (let step = 0; step < 60; step++) {
      const before = await page.evaluate(() => window.scrollY);
      await page.keyboard.press('Shift+Tab');
      if (await focused.count() === 0) break; // focus left the content for the top bar
      await expectBelowBar(page, focused);
      // The recipient has only 'es' inside the field. Its visible label must come into view too.
      if (await recipient.evaluate(el => el === document.activeElement)) {
        visitedRecipient = true;
        const label = focused.locator('xpath=ancestor::label[1]');
        await expect(label).toContainText(COPY['move.pasteRecipient']);
        await expectBelowBar(page, label);
        const path = info.outputPath('recipient-focus.png');
        await page.screenshot({ path, animations: 'disabled' });
        await info.attach('recipient-focus', { path, contentType: 'image/png' });
      }
      if (!scrolledUp && await page.evaluate(() => window.scrollY) < before) {
        scrolledUp = true;
        const path = info.outputPath('keyboard-focus.png');
        await page.screenshot({ path, animations: 'disabled' });
        await info.attach('keyboard-focus', { path, contentType: 'image/png' });
      }
    }
    // The walk moved up past the fold, so the browser had to scroll to show a control above it.
    expect(scrolledUp).toBe(true);
    expect(visitedRecipient).toBe(true);

    // Focus from lower down the page, with the same tabindex used by pageHeading.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    const heading = page.locator('main h1');
    await heading.evaluate(el => { el.tabIndex = -1; el.focus(); });
    await expect(heading).toBeFocused();
    await expectBelowBar(page, heading);
    await expect(heading).toBeInViewport({ ratio: 1 });
    expect(watch.pageErrors).toEqual([]);
  });
}

test.describe('Other Networks code fails to load', () => {
  // Capabilities allow the tab to open; no wallet or transaction is requested.
  test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

  for (const [width, height] of [[1024, 600], [768, 600]] as const) {
    test(`Enter on Try again at the bottom brings the content start below the top bar at ${width}x${height}`, async ({ page, wallet, node, watch }) => {
      await page.setViewportSize({ width, height });
      await page.route(/\/assets\/controller-[^/]+\.js$/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' }));
      await page.goto('/');
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
      await expect(page.getByRole('alert')).toHaveText(COPY['move.loadFailed']);
      await expect(page.locator('.topbar')).toHaveCSS('position', 'sticky');
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      const retry = page.getByRole('button', { name: COPY['move.retryLoad'], exact: true });
      await retry.focus(); await page.keyboard.press('Enter');
      await expect(page.getByRole('alert')).toHaveText(COPY['move.loadFailed']);
      const main = page.getByRole('main');
      await expect(main).toBeFocused();
      await expectBelowBar(page, main);
      await page.keyboard.press('Tab');
      const local = page.getByRole('button', { name: COPY['move.local'], exact: true });
      await expect(local).toBeFocused();
      await expectBelowBar(page, local);
      expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
    });
  }
});

// Review of #352: the root scroll padding also applied when focus went back to a control inside the sticky bar.
// Closing the wallet menu at scroll 433 on Pool at 1280x800 moved Chromium to 33 and WebKit by 54 px.
for (const how of ['Escape', 'Close'] as const) {
  test(`closing the wallet menu with ${how} on a scrolled Pool page leaves the page where it was at 1280x800`, async ({ page, watch }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, '/pool', COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(page.locator('.topbar')).toHaveCSS('position', 'sticky');
    await page.evaluate(() => window.scrollTo({ top: 433, behavior: 'instant' }));
    const before = await page.evaluate(() => window.scrollY);
    expect(before, 'the Pool page must be tall enough to scroll').toBeGreaterThan(100);

    const trigger = page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] });
    await trigger.click();
    const menu = page.getByRole('group', { name: COPY['wallet.chooseWallet'] });
    await expect(menu).toBeVisible();
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(1);
    if (how === 'Escape') await page.keyboard.press('Escape');
    else await menu.getByRole('button', { name: COPY['wallet.close'], exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before), 'closing the menu must not scroll the page').toBeLessThanOrEqual(1);
    expect(watch.pageErrors).toEqual([]);
  });
}
