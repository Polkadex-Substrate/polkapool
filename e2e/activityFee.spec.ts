import { COPY } from '../src/copy/en.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';

for (const scale of [1, 2]) {
  test(`Activity explains refused fees with and without a quote at ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    const kinds = ['swap', 'poolAdd', 'poolRemove'] as const;
    const records = kinds.map((kind, i) => ({
      v: 1, id: String(i + 1).repeat(8), network: NET.id, account: wallet.address, kind,
      createdMs: 1001 - i, updatedMs: 1001 - i, state: 'failed',
      legs: [{ chain: 'polkadex', kind, state: 'failed', error: { code: 'pool.Payment', copyKey: 'err.needFee.main' } }],
      amounts: kind === 'swap' ? { in: '1000000000000', outMin: '1000000', fee: '15400000000' }
        : kind === 'poolAdd' ? { pdex: '1000000000000', usdt: '1000000' }
        : { shares: '100', pdexMin: '1000000000000', usdtMin: '1000000', fee: '15400000000' },
      ...(kind === 'swap' ? { pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' } } : {}),
      appCommit: 'test', supportCode: `0x${String(i + 1).repeat(8)}`,
    }));
    const key = activityKey(NET.id);
    await page.addInitScript(({ key, records }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(records));
    }, { key, records });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    const link = page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true });
    await link.press('Enter');
    const headings = page.getByRole('region', { name: COPY['activity.localTitle'] }).locator('.activity-head');
    await expect(headings).toHaveCount(kinds.length);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const [i, kind] of kinds.entries()) {
        const heading = headings.nth(i);
        await heading.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(heading.locator('.tone-error'));
        await info.attach(`fee-${kind}-${width}-${scale}x.png`, {
          body: await heading.screenshot({ animations: 'disabled' }), contentType: 'image/png',
        });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key)).toEqual(records);
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]);
    expect(await headings.locator('.activity-title').allTextContents().then(titles => titles.slice(1))).toEqual([
      'PDEX/USDT pool deposit', 'PDEX/USDT pool withdrawal',
    ]);
    expect(await headings.locator('.tone-error').allTextContents()).toEqual([
      'You need PDEX for the network fee. The quote was 0.0154\u00a0PDEX.', 'You need PDEX for the network fee.',
      'You need PDEX for the network fee. The quote was 0.0154\u00a0PDEX.',
    ]);
  });
}
