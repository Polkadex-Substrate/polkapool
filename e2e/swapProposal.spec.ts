// The approved Swap design (#223 and #224) against the real form.
// Use the production bundle and a fake network. No wallet is injected.
import { fileURLToPath } from 'node:url';
import { loadFixture } from './support/fakeChain.ts';
import { defaultSeed, FakeNode } from './support/fakeNode.ts';
import { COPY } from '../src/copy/en.ts';
import { connection, expect, open, test as base } from './support/fixtures.ts';
import { enlarge } from './support/enlarge.ts';
import { captureSwap } from './support/swapProposal.ts';

// Unlike the empty storage fixture, this pool has a real quote. Do not
// inject the wallet used by the transaction tests into the disconnected view.
const test = base.extend<{ node: FakeNode }>({
  node: [async ({ chain }, use) => {
    const fx = loadFixture(fileURLToPath(new URL('../', import.meta.url)));
    const seed = defaultSeed('0x' + '11'.repeat(32));
    const node = new FakeNode(fx, { seed, blockTimeMs: 0 });
    chain.attach = send => node.connect(send);
    try { await use(node); } finally { node.stop(); }
  }, { auto: true }],
});

for (const width of [320, 1280]) for (const size of [1, 2]) {
  test(`Swap design, no wallet, ${width}px, ${size * 100}% text`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (size === 2) await enlarge(page, size, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const primary = page.locator('.swap-form .btn-cta');
    await expect(primary).toHaveText(COPY['nav.swap']);
    await expect(primary).toBeDisabled();
    await expect(primary).toHaveAccessibleDescription(COPY['swap.cta.enterAmount']);
    await expect(page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.locator('#swap-amount-hint')).toBeHidden();
    for (const field of ['#swap-pay', '#swap-receive']) {
      await expect(page.locator(field)).toHaveAccessibleDescription(/Enter either amount/);
    }
    await captureSwap(page, info, width, `empty-${size}x`);
    const routes = page.getByText(COPY['route.group'], { exact: true });
    const buy = page.getByRole('button', { name: COPY['route.buy'] });
    await expect(buy).toBeHidden();
    await routes.focus(); await page.keyboard.press('Enter'); await expect(buy).toBeVisible();
    await page.keyboard.press('Enter'); await expect(buy).toBeHidden();
    await page.locator('#swap-pay').fill('10');
    await expect(primary).toHaveText(COPY['wallet.connectWallet']);
    await primary.focus(); await page.keyboard.press('Enter');
    await expect(page.getByText(COPY['wallet.get'], { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#swap-pay')).toHaveValue('10');
    await expect(primary).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await captureSwap(page, info, width, `disconnected-${size}x`);
    expect(watch.pageErrors).toEqual([]);
  });
}
