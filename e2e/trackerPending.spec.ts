import { expect, test } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TESTNET } from '../src/config/networks.ts';
import { COPY } from '../src/copy/en.ts';
import { TxProgress } from '../src/ui/TxProgress.tsx';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

// Hold the shared tracker in each pending state for component screenshots.
// The real lifecycle can replace this state as soon as a new block arrives.
for (const kind of ['swap', 'pool'] as const) {
  for (const note of ['failedInBlock', 'outcomeUnknown', 'sendUnknown', undefined] as const) {
    const label = note ?? 'included';
    test(`${kind} tracker shows ${label} with the right retry state`, async ({ page }, info) => {
      const againLabel = COPY[kind === 'swap' ? 'swap.again' : 'pool.again'];
      const tracker = renderToStaticMarkup(createElement(TxProgress, {
        net: TESTNET, title: COPY[kind === 'swap' ? 'tx.title' : 'pool.tx.titleAdd'],
        state: { name: 'unconfirmed', ...(note ? { note } : {}) }, retracted: false,
        supportCode: 'example', txHash: '0x' + 'ab'.repeat(32), vars: {}, result: null,
        againLabel, onAgain: () => {},
      }));
      const css = (await (await page.request.get('/')).text()).match(/href="([^"]+\.css)"/)?.[1];
      if (!css) throw new Error('Missing app stylesheet');
      await page.route('**/pending-tracker', route => route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="${css}"></head>
          <body><main class="main"><div class="trade-workspace ${kind}-workspace">
          <section class="card swap-card ${kind === 'pool' ? 'pool-card' : ''}">${tracker}</section></div></main></body></html>`,
      }));
      for (const scale of [1, 2]) {
        if (scale === 2) await enlarge(page, scale, false, true);
        await page.goto('/pending-tracker');
        await expect(page.getByRole('list', { name: COPY['tx.steps'], exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: againLabel })).toHaveCount(note ? 0 : 1);
        const status = page.locator('.tracker-status');
        if (note === 'failedInBlock') await expect(status).toContainText('Do not try again yet.');
        if (note === 'sendUnknown') await expect(status).toContainText('Check Activity before you try again.');
        if (note === 'outcomeUnknown') await expect(status).toContainText(COPY['tx.checkingChain']);
        if (!note) await expect(status).toContainText(COPY['tx.unconfirmed']);
        for (const width of [320, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await status.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expectUncovered(status);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          await info.attach(`tracker-${kind}${note === 'failedInBlock' ? '' : '-' + label}-${width}-${scale}x.png`, {
            body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
          });
        }
      }
    });
  }
}
