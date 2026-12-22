import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test('standard Swap review shows both actions on opening at 320 x 800', async ({ page, wallet }, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  const pay = page.getByRole('textbox', { name: /^You pay/ });
  await pay.fill('1');
  await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeEnabled();
  await pay.press('Enter');
  const sheet = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
  const heading = sheet.getByRole('heading', { name: COPY['swap.reviewTitle'] });
  await expect(heading).toBeFocused();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await info.attach('swap-review-320', { body: await page.screenshot(), contentType: 'image/png' });
  await expectUncovered(heading);
  for (const name of [COPY['swap.cancel'], COPY['swap.confirm']]) {
    const button = sheet.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expectUncovered(button);
  }
  await page.keyboard.press('Escape');
  await expect(pay).toBeFocused();
});
