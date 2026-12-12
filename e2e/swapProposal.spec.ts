// The approved Swap design (#223 and #224) against the real form.
// Use the production bundle and a fake network. No wallet is injected.
import { fileURLToPath } from 'node:url';
import { loadFixture } from './support/fakeChain.ts';
import { defaultSeed, FakeNode } from './support/fakeNode.ts';
import { COPY } from '../src/copy/en.ts';
import { connection, expect, open, test as base } from './support/fixtures.ts';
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

for (const width of [320, 1280]) {
  test(`Swap design, no wallet, ${width}px`, async ({ page, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const primary = page.locator('.swap-form .btn-cta');
    await expect(primary).toHaveText(COPY['nav.swap']);
    await expect(primary).toBeDisabled();
    await expect(primary).toHaveAccessibleDescription(COPY['swap.cta.enterAmount']);
    await expect(page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await captureSwap(page, info, width, 'empty');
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
    await captureSwap(page, info, width, 'disconnected');
    expect(watch.pageErrors).toEqual([]);
  });
}
