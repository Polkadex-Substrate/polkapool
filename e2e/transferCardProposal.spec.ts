// #225. Exercise the working form with simulated wallets and networks.
import { TESTNET } from '../src/config/networks.ts';
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { checkMoveCard } from './support/layoutProposal.ts';
import { pickDirection } from './support/direction.ts';

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  for (const state of ['incoming', 'outgoing'] as const) {
    test(`Direct transfer card, ${state}, ${width}px, ${scale}x`, async ({ page, watch }, info) => {
      const incoming = state === 'incoming';
      const bridge = TESTNET.bridge!;
      expect(bridge.timeoutSeconds).toBe(0);
      const sourceName = incoming ? bridge.chainName : TESTNET.label;
      const destination = incoming ? TESTNET.label : bridge.chainName;
      const fees = incoming ? 'ETH' : 'PDEX';
      await page.setViewportSize({ width, height: 900 });
      if (scale > 1) await enlarge(page, scale, false);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      const capture = async (label: string) => {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await info.attach(label + '.png', { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
      };
      await expect(page.locator('.swap-form .local-token')).toHaveCount(2);
      if (incoming) {
        await capture('local-swap');
        const modes = page.getByRole('group', { name: COPY['move.mode'] }).getByRole('button');
        await expect(modes).toHaveText(['On Polkadex', 'Other Networks']);
        for (const button of await modes.all()) {
          expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
        }
      }
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
      await pickDirection(page, incoming ? 'in' : 'out');
      await page.getByRole('combobox', { name: 'From ' + sourceName, exact: true }).selectOption('USDT');
      await expect(page.getByRole('combobox', { name: 'To ' + destination, exact: true })).toHaveValue('USDT');
      await checkMoveCard(page);
      const panels = page.locator('.move-card .token-panel');
      expect(await panels.count()).toBe(2);
      await expect(panels.first().getByRole('combobox', { name: 'From ' + sourceName, exact: true })).toHaveValue('USDT');
      await expect(panels.first().getByLabel('Amount of tUSDT')).toHaveValue('');
      await expect(panels.last().getByRole('combobox', { name: 'To ' + destination, exact: true })).toHaveValue('USDT');
      await expect(panels.last().getByRole('status', { name: 'Tokens you get when they arrive' })).toHaveText(COPY['value.unknown']);
      // A direct move finishes at delivery. A later swap is a separate choice.
      const steps = page.locator('.move-card .move-steps li');
      expect(await steps.count()).toBe(2);
      await expect(steps.last()).toHaveText(COPY['move.stepDelivery']);
      await expect(page.locator('.move-details .move-intro')).toContainText('You can include a swap on Polkadex.');
      const summary = page.locator('.move-card .quote-summary');
      for (const [label, unit] of [[COPY['move.tokenFee'], 'tUSDT'], ['Fee to deliver the funds', fees], [COPY['wallet.gas'], fees]] as const) {
        const row = summary.locator('dl > div').filter({ hasText: label });
        await expect(row.locator('dt')).toHaveText(label + ' (' + unit + ')');
        await expect(row.locator('dd')).toHaveText(COPY['value.unknown']);
      }
      await expect(summary.getByText(COPY[incoming ? 'move.waitIn' : 'move.waitOut'])).toBeVisible();
      await expect(summary.getByText(COPY['move.expiryNoteNone'])).toBeVisible();
      await expect(page.getByText(COPY['move.separate'], { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Send to another address' }).click();
      await expect(page.getByLabel(incoming ? COPY['move.pasteRecipient'] : 'Address that gets the funds on Sepolia')).toBeVisible();
      await expect(page.locator('.move-wallets button')).toHaveCount(2);
      const action = page.locator('.move-card .btn-cta');
      await expect(action).toHaveCount(1);
      await expect(action).toBeDisabled();
      await expect(action).toHaveAccessibleDescription(COPY['move.enterAmount']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(panels.first().getByLabel('Amount of tUSDT')).toHaveAccessibleDescription(COPY['move.enterAmount']);
      await capture('working');
      await panels.first().getByLabel('Amount of tUSDT').fill('2');
      await expect(action).toBeEnabled();
      await expect(action).toHaveText(incoming ? 'Connect Polkadex to receive' : 'Connect Polkadex to send');
      await checkMoveCard(page);
      await capture('needs-wallet');
      await panels.last().getByRole('combobox').selectOption('PDEX');
      await expect(action).toBeDisabled();
      await expect(summary.locator('dt').first()).toHaveText('Move fee (PDEX)');
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  }
}
