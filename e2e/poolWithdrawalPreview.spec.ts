// #225. Preserve each figure when the withdrawal preview wraps on a phone.
import type { Locator } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`Pool withdrawal preview at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    let requests = 0;
    wallet.signPayload = () => { requests++; throw new Error('Unexpected wallet request'); };
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    await connectWallet(page, wallet);
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }).check();
    const action = page.getByRole('button', { name: COPY['pool.cta.reviewRemove'], exact: true });
    await expect(action).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    const capture = async (label: string, target: Locator) => {
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await info.attach(label, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    const limit = page.locator('form .pool-line');
    const rows = page.locator('.pool-out > div');
    // Half of this wallet's shares, with the default 0.5% protection on each token.
    await expect(limit).toContainText('14,142,135,623,730');
    await expect(rows.locator('dd')).toHaveText([
      '7,071,067,811,865', '9,999.999999 PDEX and 4,999.999999 tUSDT', '9,949.999999 PDEX and 4,975 tUSDT',
    ]);
    const figures = page.locator('form .pool-line .review-number, .pool-out .review-number');
    await expect(figures).toHaveText([
      '14,142,135,623,730', '7,071,067,811,865', '9,999.999999', '4,999.999999', '9,949.999999', '4,975',
    ]);
    // Ordinary figures must fit including the last digit, even with a doubled root size.
    const expectWhole = async (figures: Locator) => {
      for (const figure of await figures.all()) {
        expect(await figure.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap');
        expect.soft(await figure.evaluate(el => el.scrollWidth - el.clientWidth), await figure.textContent() ?? '').toBeLessThanOrEqual(1);
      }
    };
    const held = page.locator('.pool-position .review-number').first();
    await expect(held).toHaveText('14,142,135,623,730');
    await expectWhole(held);
    await expectWhole(figures);
    await capture('limit', limit);
    await capture('shares', rows.nth(0));
    await capture('estimate', rows.nth(1));
    await capture('minimum', rows.nth(2));
    const field = page.locator('input[name="shares"]');
    const issue = page.locator('#pool-issue');
    for (const [label, value, message] of [
      ['fraction', '1.5', COPY['pool.sharesGrammar']],
      ['small', '1', t('pool.removeTooSmall', { min: '1,415' })],
      ['excess', '14142135623731', t('pool.moreThanHeld', { held: '14,142,135,623,730' })],
    ] as const) {
      await field.fill(value);
      await expect(field).toHaveAccessibleDescription(message);
      await expect(action).toBeDisabled();
      await expect(rows).toHaveCount(0);
      if (label !== 'fraction') await expect(issue.locator('.review-number')).toHaveText(label === 'small' ? '1,415' : '14,142,135,623,730');
      await expectWhole(issue.locator('.review-number'));
      await capture(label, issue);
    }
    expect(requests).toBe(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}

// At a larger zoom a share count can scroll. Check access to its last digit.
test('a long withdrawal limit can be read with the keyboard at triple text size', async ({ page, wallet, node }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await enlarge(page, 3, false, true);
  await open(page, '/pool', COPY['nav.pool']);
  await connectWallet(page, wallet);
  await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
  await page.locator('input[name="shares"]').fill('14142135623731');
  await page.evaluate(() => document.fonts.ready);
  const excess = page.locator('#pool-issue .review-number');
  await expect(excess).toHaveText('14,142,135,623,730');
  await expect(excess).toHaveAttribute('tabindex', '0');
  await excess.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await excess.focus();
  await expect(excess).toBeFocused();
  expect(await excess.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(1);
  await expect.poll(async () => {
    await excess.press('ArrowRight');
    return excess.evaluate(el => el.scrollWidth - el.clientWidth - el.scrollLeft);
  }, { intervals: [100] }).toBeLessThanOrEqual(1);
  await expectUncovered(excess);
  expect(wallet.signed).toHaveLength(0);
  expect(node.included).toHaveLength(0);
});
