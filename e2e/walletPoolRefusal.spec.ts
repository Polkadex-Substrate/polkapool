import { COPY } from '../src/copy/en.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { enlarge } from './support/enlarge.ts';
import { captureWarning } from './support/screenVisibility.ts';

const refusals = [
  {
    name: 'bad-proof', reason: 'Transaction has a bad signature',
    lines: [COPY['err.badProof.main'], COPY['err.badProof.second']],
    previous: ['Your wallet approved this for a different network version.', 'Update your wallet or try another one.'],
  },
  {
    name: 'stale', reason: 'Transaction is outdated',
    lines: [COPY['err.replaced.main']],
    previous: ['Another approval from this wallet replaced this one. Nothing from this one happened.'],
  },
];

for (const refusal of refusals) for (const width of [1280, 320]) for (const scale of [1, 2]) {
  test(`swap explains ${refusal.name} at ${width}px ${scale}x`, async ({ page, wallet, node, chain }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    let submissions = 0;
    chain.attach = send => {
      const socket = node.connect(send);
      return {
        close: () => socket.close(),
        message(text) {
          const { id, method } = JSON.parse(text) as { id: number; method: string };
          if (method !== 'author_submitAndWatchExtrinsic' && method !== 'author_submitExtrinsic') return socket.message(text);
          submissions++;
          send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: 1010, message: 'Invalid Transaction: ' + refusal.reason } }));
        },
      };
    };
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

    const warning = page.locator('.tracker-status');
    await expect(warning.locator('p')).toHaveText(refusal.lines);
    expect(submissions).toBe(1);
    const label = `${refusal.name}-${width}-${scale}x.png`;
    await captureWarning(warning, info, 'after-' + label);

    // Reconstruct only the previous wording from 6d1b7c6 after all app assertions.
    // This is a visual comparison, not a run of the previous build.
    await warning.locator('p').evaluateAll((lines, previous) => {
      lines.forEach((line, i) => { line.textContent = previous[i]!; });
    }, refusal.previous);
    await captureWarning(warning, info, 'previous-copy-' + label);
  });
}
