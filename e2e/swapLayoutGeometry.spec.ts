// Layout characterization; the mobile case also guards the Activity overflow
// reported in PR #82, CI job 138205705703 (320px with 125% text).
// These assertions need the real browser; source dimensions alone do not prove overlap.
import type { Locator, Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations, expect, open, test } from './support/fixtures.ts';

const tolerance = 0.5; // CSS subpixel rounding, not permission to clip a character.
async function ready(page: Page) {
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await expect(page.getByRole('button', { name: COPY['swap.flip'], exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
async function settled(control: Locator) {
  await control.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
  });
}
async function expectFlipBetweenPanels(page: Page) {
  const panels = page.locator('.swap-workspace .panels > .token-panel');
  await expect(panels).toHaveCount(2);
  const left = await panels.nth(0).boundingBox(), right = await panels.nth(1).boundingBox();
  const flip = await page.getByRole('button', { name: COPY['swap.flip'], exact: true }).boundingBox();
  expect(left).not.toBeNull(); expect(right).not.toBeNull(); expect(flip).not.toBeNull();
  expect(flip!.x).toBeGreaterThanOrEqual(left!.x + left!.width - tolerance);
  expect(flip!.x + flip!.width).toBeLessThanOrEqual(right!.x + tolerance);
  expect(flip!.y).toBeGreaterThanOrEqual(Math.max(left!.y, right!.y) - tolerance);
  expect(flip!.y + flip!.height).toBeLessThanOrEqual(Math.min(left!.y + left!.height, right!.y + right!.height) + tolerance);
}

for (const width of [768, 1280]) {
  test(`desktop flip stays between token panels at ${width}px: rest, keyboard focus and settled hover`, async ({ page, watch }) => {
    await page.setViewportSize({ width, height: 900 }); await ready(page);
    const flip = page.getByRole('button', { name: COPY['swap.flip'], exact: true });
    await expectFlipBetweenPanels(page);
    await page.locator('#swap-pay').focus();
    for (let step = 0; step < 10 && !await flip.evaluate((el) => el === document.activeElement); step++) await page.keyboard.press('Tab');
    await expect(flip).toBeFocused(); await expectFlipBetweenPanels(page);
    await flip.hover(); await settled(flip); await expectFlipBetweenPanels(page);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}

for (const width of [320, 360]) for (const enlarged of [false, true]) {
  test(`mobile navigation labels fit individual links at ${width}px with ${enlarged ? '125% text' : 'default text'}`, async ({ page, watch }) => {
    // Override only nav text size in the served stylesheet to emulate text enlargement.
    // This is not browser page zoom and does not pretend to test deviceScaleFactor.
    if (enlarged) await page.route('**/*.css', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\n.tabs a { font-size: 16.25px !important; }` });
    });
    await page.setViewportSize({ width, height: 800 }); await ready(page);
    const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
    const links = nav.getByRole('link'); await expect(links).toHaveCount(5);
    const geometry = await links.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return { name: element.textContent, left: box.left, right: box.right, top: box.top, bottom: box.bottom,
        textLeft: text.left, textRight: text.right, textTop: text.top, textBottom: text.bottom,
        textWidth: text.width, fontSize: Number.parseFloat(getComputedStyle(element).fontSize) };
    }));
    for (const [index, box] of geometry.entries()) {
      expect(box.fontSize).toBeCloseTo(enlarged ? 16.25 : 13, 1);
      expect(box.textWidth, `${box.name}: measurable text`).toBeGreaterThan(0);
      expect(box.left).toBeGreaterThanOrEqual(-tolerance); expect(box.right).toBeLessThanOrEqual(width + tolerance);
      expect(box.textLeft, `${box.name}: left edge`).toBeGreaterThanOrEqual(box.left - tolerance);
      expect(box.textRight, `${box.name}: right edge`).toBeLessThanOrEqual(box.right + tolerance);
      expect(box.textTop).toBeGreaterThanOrEqual(box.top - tolerance); expect(box.textBottom).toBeLessThanOrEqual(box.bottom + tolerance);
      if (index > 0) {
        expect(box.left).toBeGreaterThanOrEqual(geometry[index - 1]!.right - tolerance);
        expect(box.textLeft).toBeGreaterThanOrEqual(geometry[index - 1]!.textRight - tolerance);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
