import type { Locator } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`Swap fields, fee retry and quote refresh at ${width}px with ${scale}x text`, async ({ page, chain, node, wallet, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale === 2) await enlarge(page, 2, false, true);
    const attach = chain.attach!, pending: Array<() => void> = [];
    let failFee = true, hold = false;
    chain.attach = send => {
      const served = attach(send);
      return { close: () => served.close(), message(text) {
        const { method, params, id } = JSON.parse(text);
        if (failFee && method === 'state_call' && params[0] === 'TransactionPaymentApi_query_info') {
          send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'fee unavailable' } }));
        } else if (hold && method.startsWith('state_')) pending.push(() => served.message(text));
        else served.message(text);
      } };
    };
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const lines = (target: Locator) => target.evaluate(el => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return text.getClientRects().length;
    });
    const capture = async (name: string, target: Locator) => {
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      // Avoid a tall, round badge with letters crossing its curved edge.
      if (['receive', 'pay', 'refresh'].includes(name)) {
        expect.soft(await lines(target), name + ' badge should fit on one line').toBe(1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await info.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    };
    const retry = page.getByRole('button', { name: COPY['swap.feeRetry'], exact: true });
    const max = page.getByRole('button', { name: COPY['swap.max'], exact: true });
    const failure = page.getByText(COPY['preflight.feeFailed'], { exact: true });
    await expect(failure).toBeVisible();
    await expect(max).toBeDisabled();
    await capture('fee', failure);
    failFee = false;
    await retry.press('Enter');
    await expect(max).toBeEnabled();
    await expect(failure).toHaveCount(0);
    await page.locator('#swap-pay').fill('10');
    const tag = page.locator('#swap-receive-tag');
    await expect(tag).toHaveText(COPY['swap.estimate']);
    await capture('receive', tag);
    hold = true;
    try {
      node.tick();
      await expect(tag).toHaveText(COPY['value.updating']);
      await capture('refresh', tag);
      const amounts = page.locator('.swap-form .quote-essentials dd');
      await expect(amounts).toHaveText([COPY['value.updating'], COPY['value.updating']]);
      for (const amount of await amounts.all()) {
        expect.soft(await lines(amount), 'No split words in a pending amount').toBe(1);
      }
      await capture('summary', page.locator('.swap-form .quote-essentials'));
      const details = page.locator('.swap-form .quote-summary details');
      await details.locator('summary').press('Enter');
      const checks = details.locator('dd').filter({ hasText: COPY['value.updating'] });
      await expect(checks).toHaveCount(2);
      for (const [index, value] of (await checks.all()).entries()) {
        expect.soft(await lines(value), 'Pending details should fit on one line').toBe(1);
        await capture(index === 0 ? 'price change' : 'pool fee', value);
      }
    } finally {
      hold = false;
      for (const release of pending) release();
    }
    await expect(tag).toHaveText(COPY['swap.estimate']);
    await page.getByRole('button', { name: COPY['swap.flip'], exact: true }).press('Enter');
    await expect(page.locator('#swap-pay')).toHaveAccessibleName('You pay tUSDT');
    await page.locator('#swap-receive').fill('4');
    const payTag = page.locator('#swap-pay-tag');
    await expect(payTag).toHaveText(COPY['swap.estimate']);
    await expect(tag).toHaveCount(0);
    await capture('pay', payTag);
    expect(wallet.signed).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}

for (const [width, scale] of [[320, 1], [390, 1], [320, 2], [1280, 1]] as const) {
  test(`Swap quote fits before the token at ${width}px and ${scale}x text`, async ({ page, node, wallet, watch }) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale === 2) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.evaluate(() => document.fonts.ready);
    for (const [entered, computed] of [['pay', 'receive'], ['receive', 'pay']] as const) {
      const input = page.locator('#swap-' + entered);
      await input.fill(entered === 'pay' ? '10' : '4');
      const quote = page.locator('#swap-' + computed);
      await expect(page.locator('#swap-' + computed + '-tag')).toHaveText(COPY['swap.estimate']);
      await expect(quote).toHaveValue(/^\d+\.\d{4,6}$/);
      const size = await quote.evaluate(el => ({ inside: el.clientWidth, text: el.scrollWidth, row: el.parentElement!.clientWidth }));
      // Numbers wider than a whole row may scroll at enlarged text.
      expect.soft(size.inside, computed).toBeGreaterThanOrEqual(Math.min(size.text, size.row) - 1);
      await expect(input).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });
}
