// Real Pool forms on a simulated network, with no injected wallet.
import { COPY } from '../src/copy/en.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, expect, open } from './support/fixtures.ts';

for (const width of [320, 390, 1280]) for (const size of [1, 2]) for (const tab of ['deposit', 'withdrawal']) {
  test(`Pool card, ${tab}, ${width}px, ${size * 100}% text`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (size === 2) await enlarge(page, size, false);
    await open(page, '/pool', COPY['nav.pool']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const add = tab === 'deposit';
    if (!add) await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    const action = page.locator('form .btn-cta');
    const amount = page.locator(add ? '#pool-add-PDEX' : 'input[name="shares"]');
    const reason = add ? 'Type an amount.' : COPY['pool.cta.chooseAmount'];
    const capture = async (state: string) => {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
      await info.attach(`${tab}-${width}-${size}x-${state}.png`, { body, contentType: 'image/png' });
    };
    await expect(amount).toBeVisible();
    await capture('empty');
    await expect(action).toHaveText(add ? 'Add liquidity' : COPY['pool.tab.remove']);
    await expect(action).toBeDisabled();
    await expect(action).toHaveAccessibleDescription(reason);
    await expect(amount).toHaveAccessibleDescription(reason);
    await expect(page.locator('#pool-issue')).toBeHidden();
    await expect(page.getByRole('link', { name: 'What do I get?' })).toHaveCount(0);
    if (!add) {
      const labelStyle = (label: string) => page.getByText(label, { exact: true }).evaluate(el => {
        const { fontSize, fontWeight } = getComputedStyle(el);
        return { fontSize, fontWeight };
      });
      expect(await labelStyle(COPY['pool.remove.exactLabel'])).toEqual(await labelStyle(COPY['pool.remove.percentLabel']));
    }
    await expect(page.locator('.pool-position')).toBeHidden();
    if (add) await expect(page.getByRole('link', { name: 'Learn more' })).toBeVisible();
    if (width === 320) {
      // Checking the document order alone misses sticky controls covering a field or warning.
      const bounds = await page.evaluate(() => ({
        hint: document.querySelector('#pool-issue')!.getBoundingClientRect().bottom,
        action: document.querySelector('form .btn-cta')!.getBoundingClientRect().top,
      }));
      expect(bounds.action).toBeGreaterThanOrEqual(bounds.hint);
    }
    if (add) {
      for (const [state, note] of [
        ['risk', page.locator('.pool-notes .info-chip')],
        ['fees', page.locator('.pool-notes p').filter({ hasText: '0.3%' })],
      ] as const) {
        await note.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(note);
        await info.attach(state, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      }
    }
    const value = add ? '10' : '10000';
    await amount.fill(value);
    await amount.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await expectUncovered(amount);
    await expect(action).toHaveText(COPY['wallet.connectWallet']);
    if (add) {
      await page.keyboard.press('Tab');
      await expect(page.locator('#pool-add-USDT')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Learn more' })).toBeFocused();
    }
    await page.keyboard.press('Tab');
    await expect(action).toBeFocused();
    await expectUncovered(action);
    await page.keyboard.press('Enter');
    await expect(page.getByText(COPY['wallet.get'], { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
    await expect(amount).toHaveValue(value);
    await capture('disconnected');
    expect(watch.pageErrors).toEqual([]);
  });
}
