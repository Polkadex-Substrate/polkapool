// Design comparisons only. Use the actual disconnected screen as the
// starting point, then replace it with a static copy without event listeners.
import type { ElementHandle } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { layoutProposal } from './support/layoutProposal.ts';

for (const width of [320, 1280]) for (const state of ['incoming', 'outgoing'] as const) {
  test(`Move design, ${state}, ${width}px`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await page.getByRole('combobox', { name: COPY['move.direction'], exact: true }).selectOption(state === 'incoming' ? 'in' : 'out');
    const action = page.locator('form .btn-cta');
    await expect(action).toHaveText(COPY['move.review']);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const capture = async (stage: string) => {
      const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
      await info.attach(`${state}-${width}-${stage}.png`, { body, contentType: 'image/png' });
    };
    await capture('before');
    const source = await page.locator('body').elementHandle() as ElementHandle<HTMLElement>;
    const model = await page.evaluateHandle(layoutProposal, { source, copy: COPY, state });
    await model.evaluate(preview => document.body.replaceWith(preview));
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(COPY['swap.cta.enterAmount']);
    await expect(action).toHaveText(COPY['move.review']);
    await expect(page.getByText(COPY['move.separate'], { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: COPY['move.direction'], exact: true })).toHaveValue(state === 'incoming' ? 'in' : 'out');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await capture('proposal');
    expect(watch.pageErrors).toEqual([]);
  });
}
