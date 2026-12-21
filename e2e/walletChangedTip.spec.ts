import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { enlarge } from './support/enlarge.ts';
import { captureWarning } from './support/screenVisibility.ts';

test.use({ returnsSignedTransaction: true });

for (const width of [1280, 320]) for (const scale of [1, 2]) {
  test(`a wallet-built swap with a changed tip is refused before any submission RPC at ${width}px ${scale}x`, async ({ page, wallet, node }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    // Change the wallet's copy of the request. Use its normal signer and extension bridge
    // so the browser has to receive the signed transaction to identify the changed tip.
    const signPayload = wallet.signPayload.bind(wallet);
    wallet.signPayload = (requested) => signPayload({ ...requested, tip: '0x01' });

    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

    const warning = page.locator('.tracker-status').filter({ hasText: COPY['err.walletChanged.main'] });
    await expect.soft(warning.getByText(COPY['err.walletChanged.main'], { exact: true })).toBeVisible();
    await expect.soft(warning.getByText(COPY['err.walletChanged.second'], { exact: true })).toBeVisible();
    await expect.soft(warning.locator('p')).toHaveText([COPY['err.walletChanged.main'], COPY['err.walletChanged.second']]);
    expect(wallet.signed.map((payload) => BigInt(payload.tip))).toEqual([1n]);
    expect(node.calls.filter((method) => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
    await captureWarning(warning, info, `changed-tip-${width}-${scale}x.png`);
  });
}
