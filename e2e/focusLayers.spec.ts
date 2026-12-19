// #352: a layer above the bar must not move the underlying page.
import type { Page } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

async function settledY(page: Page) {
  return page.evaluate(async () => {
    // Wait through the browser focus scroll and the app's deferred reveal.
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return scrollY;
  });
}

async function scrolledPool(page: Page) {
  await open(page, '/pool', COPY['nav.pool']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; scrollTo({ top: 433, behavior: 'instant' }); });
  await expect(page.locator('.topbar')).toHaveCSS('position', 'sticky');
  const y = await settledY(page);
  expect(y).toBeGreaterThan(100);
  return y;
}

test('focusing the fixed skip link keeps a scrolled page still', async ({ page }) => {
  const y = await scrolledPool(page);
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();
  expect(await settledY(page)).toBe(y);
});

test('the feedback tray keeps the page still on open and repeated focus', async ({ page }) => {
  const y = await scrolledPool(page);
  await page.locator('.feedback-tab').click();
  const close = page.locator('.feedback-close');
  await expect(close).toBeFocused();
  expect(await settledY(page)).toBe(y);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  expect(await settledY(page)).toBe(y);
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  expect(await settledY(page)).toBe(y);
});

test('the swap review keeps the page still on open and keyboard wrap', async ({ page, wallet, node, watch }) => {
  await page.setViewportSize({ width: 768, height: 600 });
  await page.goto('/');
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: COPY['swap.pay'] + ' PDEX' }).fill('10');
  const review = page.getByRole('button', { name: COPY['swap.review'], exact: true });
  await expect(review).toBeEnabled();
  await review.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  // Playwright can scroll again as the quote settles. Compare with the actual press.
  await review.evaluate(button => button.addEventListener('pointerdown', () => {
    button.setAttribute('data-press-y', String(window.scrollY));
  }, { once: true }));
  await review.click();
  const y = Number(await review.getAttribute('data-press-y'));
  expect(y).toBeGreaterThan(0);
  const dialog = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
  await expect(dialog.getByRole('heading')).toBeFocused();
  expect(await settledY(page)).toBe(y);
  await expect(dialog.getByRole('button', { name: COPY['swap.confirm'], exact: true })).toBeEnabled();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const close = dialog.getByRole('button', { name: COPY['wallet.close'], exact: true });
  await expect(close).toBeFocused();
  await expect(close).toBeInViewport();
  expect(await settledY(page)).toBe(y);
  expect(wallet.signed).toHaveLength(0);
  expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]);
});

test('a pointer press just below the sticky bar keeps the click', async ({ page }) => {
  await scrolledPool(page);
  const point = await page.evaluate(() => {
    const bottom = document.querySelector('.topbar')!.getBoundingClientRect().bottom;
    const button = document.createElement('button');
    button.id = 'press-target';
    button.textContent = 'Press';
    button.style.cssText = 'position:absolute; left:50px; width:120px; height:44px; top:' + (scrollY + bottom - 22) + 'px';
    button.addEventListener('click', () => { button.textContent = 'Clicked'; });
    document.body.append(button);
    return { x: 90, y: bottom + 3 };
  });
  const y = await settledY(page);
  const target = page.locator('#press-target');
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await expect(target).toBeFocused();
  const pressed = await settledY(page);
  await page.mouse.up();
  expect(await target.textContent()).toBe('Clicked');
  expect(pressed).toBe(y);
});
