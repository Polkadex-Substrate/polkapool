import type { Locator, TestInfo } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { captureWarning, expectUncovered } from './support/screenVisibility.ts';

test.use({ blockTimeMs: 0 });

async function capture(line: Locator, info: TestInfo, name: string) {
  const page = line.page();
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 1200 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await line.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expectUncovered(line);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await info.attach(`${name}-${width}.png`, {
      body: await line.screenshot({ animations: 'disabled' }), contentType: 'image/png',
    });
  }
}

for (const card of ['swap', 'pool'] as const) for (const scale of [1, 2]) {
  test(`${card} closes review on a network update at ${scale}x text`, async ({ page, wallet, chain, node, watch }, info) => {
    const swap = card === 'swap';
    if (scale > 1) await enlarge(page, scale, false, true);
    // Announce a version change on the real subscription. Hold the new
    // metadata request so the client reaches its normal approval deadline.
    let announce!: () => void;
    let held = false, updating = false;
    chain.attach = send => {
      const served = node.connect(text => {
        const reply = JSON.parse(text);
        if (reply.method === 'state_runtimeVersion') {
          announce = () => {
            updating = true;
            reply.params.result.specVersion++;
            send(JSON.stringify(reply));
          };
        }
        send(text);
      });
      return { close: () => served.close(), message(text) {
        if (updating && JSON.parse(text).method === 'state_getMetadata') held = true;
        else served.message(text);
      } };
    };
    await page.clock.install();
    await open(page, swap ? '/' : '/pool', COPY[`nav.${card}`]);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY[swap ? 'swap.pay' : 'pool.add.label']} PDEX` }).fill('10');
    const review = page.getByRole('button', { name: COPY[swap ? 'swap.review' : 'pool.cta.reviewAdd'], exact: true });
    await expect(review).toBeEnabled();
    await review.press('Enter');
    const dialog = page.getByRole('dialog', { name: COPY[swap ? 'swap.reviewTitle' : 'pool.review.addTitle'] });
    await expect(dialog).toBeVisible();
    announce();
    await expect(dialog).toHaveCount(0);
    const notice = page.getByRole('alert', { name: COPY['runtime.approvals'] });
    await expect(notice).toContainText(COPY['runtime.checking']);
    await expect.poll(() => held).toBe(true);
    const issue = page.locator(`#${card}-issue[role="status"]`);
    const reason = issue.getByText(COPY['conn.upgraded'], { exact: true });
    await expect(review).toBeDisabled();
    await expect(reason).toBeVisible();
    await capture(reason, info, `${card}-review-${scale}x`);
    await capture(issue.getByText(COPY['runtime.checking'], { exact: true }), info, `${card}-checking-${scale}x`);
    await page.clock.fastForward(30_001);
    await expect(notice).toContainText(COPY['runtime.updateDelayed']);
    await expect(review).toBeDisabled();
    await capture(issue.getByText(COPY['runtime.updateDelayed'], { exact: true }), info, `${card}-delay-${scale}x`);
    // On a narrow screen the alert can be taller than the available space.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await captureWarning(notice, info, `alert-${card}-${scale}x.png`);
    await expect(page.locator('.strip').filter({ has: notice }).getByRole('button', { name: COPY['move.reloadPage'] })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });
}
