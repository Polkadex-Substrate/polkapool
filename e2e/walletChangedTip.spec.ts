import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';

test.use({ returnsSignedTransaction: true });

test('a wallet-built swap with a changed tip is refused before any submission RPC', async ({ page, wallet, node }) => {
  // Change the wallet's copy of the request. Use its normal signer and extension bridge
  // so the browser has to receive the signed transaction to identify the changed tip.
  const signPayload = wallet.signPayload.bind(wallet);
  wallet.signPayload = (requested) => {
    const { id, signature } = signPayload({ ...requested, tip: '0x01' });
    return { id, signature };
  };

  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
  await page.getByRole('button', { name: COPY['swap.review'] }).click();
  const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
  await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

  await expect.soft(page.getByText(COPY['err.walletChanged.main'], { exact: true })).toBeVisible();
  expect(wallet.signed.map((payload) => BigInt(payload.tip))).toEqual([1n]);
  expect(node.calls.filter((method) => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
});
