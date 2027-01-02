// #225. Reject an invalid amount before requesting wallet access.
import { COPY } from '../src/copy/en.ts';
import storage from '../test/fixtures/storage-394.json' with { type: 'json' };
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { pickDirection } from './support/direction.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`Move amount errors at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }, info) => {
    node.seedReviewStorage(storage.entries);
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    const form = page.locator('.move-card form');
    const amount = form.getByRole('textbox', { name: /^Amount of/ });
    const action = form.locator('button[type=submit]');
    const alert = form.getByRole('alert');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const [direction, token, value, error] of [
      ['in', 'PDEX', '0', 'move.amountInvalid'],
      // Valid at 18 places on Sepolia, not at 12 on Polkadex.
      ['in', 'PDEX', '0.0000000000001', 'move.precision'],
      ['out', 'USDT', '1.0000001', 'move.amountInvalid'],
    ] as const) {
      await pickDirection(form, direction);
      await form.getByRole('combobox', { name: /^From / }).selectOption(token);
      await amount.fill(value);
      await expect(alert).toHaveCount(0);
      await expect(action).toHaveText(COPY[direction === 'in' ? 'move.receivePolkadex' : 'move.sendPolkadex']);
      await action.press('Enter');
      await expect(alert).toHaveText(COPY[error]);
      await expect(amount).toHaveValue(value);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.wallet-panel')).toHaveCount(0);
      await alert.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(alert);
      expect(await alert.evaluate(el => {
        const box = el.getBoundingClientRect(), tab = document.querySelector('.feedback-tab')?.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
          box.left >= 0 && box.right <= innerWidth && (!tab || box.right <= tab.left || box.bottom <= tab.top || box.top >= tab.bottom);
      })).toBe(true);
      await info.attach(direction + '-' + error, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    }
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}
