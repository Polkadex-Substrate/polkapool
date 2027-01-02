// #225. Exercise the working form with simulated wallets and networks.
import { COPY, t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { checkMoveCard } from './support/layoutProposal.ts';
import { pickDirection } from './support/direction.ts';

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  for (const first of [false, true]) {
    test(`Connected transfer card, ${first ? 'swap first' : 'direct'}, ${width}px, ${scale}x`, async ({ page, watch, wallet, node }, info) => {
      const chain = NET.bridge!.chainName, recipient = '0x' + '12'.repeat(20);
      expect(NET.bridge!.timeoutSeconds).toBe(0);
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await page.getByRole('button', { name: COPY['move.across'] }).click();
      await pickDirection(page, 'out');
      const to = page.getByRole('combobox', { name: 'To ' + chain, exact: true });
      await to.selectOption(first ? 'PDEX' : 'USDT');
      await page.locator('.move-details > summary').click();
      const swap = page.getByRole('checkbox', { name: /First swap/ });
      if (first) { await swap.focus(); await page.keyboard.press('Space'); }
      const from = page.getByRole('combobox', { name: 'From ' + NET.label, exact: true });
      await expect(from).toHaveValue('USDT');
      const amount = page.getByLabel('Amount of tUSDT');
      await page.getByRole('button', { name: 'Send to another address' }).click();
      const address = page.getByLabel(t('move.recipient', { chain }));
      await amount.fill('12.50');
      await address.fill(recipient);
      const action = page.locator('.move-card .btn-cta');
      await expect(action).toHaveText(COPY[first ? 'move.startSwap' : 'move.review']);
      await expect(action).toBeEnabled();
      const capture = async (name: string) => {
        await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); return document.fonts.ready.then(() => undefined); });
        await info.attach(name, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
      };
      await checkMoveCard(page);
      await expect(page.getByText(first ? 'Check what you will get in the move review after the swap.' : 'Check what you will get in the move review.', { exact: true })).toBeVisible();
      const panels = page.locator('.move-card .token-panel');
      await expect(panels).toHaveCount(2);
      await expect(from).toHaveValue('USDT');
      await expect(to).toHaveValue(first ? 'PDEX' : 'USDT');
      await expect(swap).toBeChecked({ checked: first });
      await expect(amount).toHaveValue('12.50');
      await expect(address).toHaveValue(recipient);
      await expect(page.getByRole('button', { name: COPY['wallet.connectWallet'] })).toBeVisible();
      await expect(page.getByRole('button', { name: COPY['move.connectEthereum'] })).toBeVisible();
      const steps = [t('move.stepOut', { chain }), COPY['move.stepDelivery']];
      if (first) steps.unshift(COPY['move.stepSwap']);
      expect.soft(await page.locator('.move-steps li').allTextContents()).toEqual(steps);
      const summary = page.locator('.move-card .quote-summary');
      if (first) {
        expect.soft(await summary.getByRole('heading').allTextContents()).toEqual([COPY['move.stepSwap'], COPY['move.reviewTitle']]);
        expect.soft(await summary.locator('dl').first().locator('dt').allTextContents()).toEqual(['Pool fee (tUSDT)', 'Polkadex network fee (PDEX)']);
      }
      const labels = first ? ['Pool fee (tUSDT)', 'Polkadex network fee (PDEX)', 'Move fee (PDEX)'] : ['Move fee (tUSDT)'];
      labels.push('Fee to deliver the funds (PDEX)', 'Network fees (PDEX)');
      expect.soft(await summary.locator('dt').allTextContents()).toEqual(labels);
      expect.soft(await summary.locator('dd').allTextContents()).toEqual(labels.map(() => COPY['value.unknown']));
      // A short fee value may wrap between words but must never split one.
      const broken = await summary.locator('dd').evaluateAll(values => values.flatMap(value => {
        const text = value.firstChild!;
        const range = document.createRange();
        return [...text.textContent!.matchAll(/\S+/g)].flatMap(match => {
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          return range.getClientRects().length > 1 ? [match[0]] : [];
        });
      }));
      expect(broken).toEqual([]);
      await expect(panels.last().getByRole('status', { name: 'Tokens you get when they arrive' })).toHaveText(COPY['value.unknown']);
      await expect(summary.getByText(COPY['move.waitOut'])).toBeVisible();
      await expect(summary.getByText(COPY['move.expiryNoteNone'])).toBeVisible();
      await expect(page.getByText(COPY['move.separate'], { exact: true })).toBeVisible();
      expect.soft(await page.getByText(COPY['move.enterAmount'], { exact: true }).count()).toBe(0);
      await expect(action).toHaveText(COPY[first ? 'move.startSwap' : 'move.review']);
      expect(await action.isEnabled()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await capture('working');
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.pageErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
    });
  }
}
