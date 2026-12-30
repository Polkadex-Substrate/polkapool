// #225. Render simulated receipts with the built styles. Leave the release flags off.
// The browser loads static markup only, with no wallet or application script.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test('Notices about missing receipt amounts fit both widths and text scales', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'receipt-preview');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', 'test/ui/transactionViews.test.tsx',
      '-t', 'swap tracker explains finalized|tracker handles tiny positions',
    ], { env: { ...process.env, POLKAPOOL_RECEIPT_PREVIEWS: dir }, timeout: 60_000 });
    const styles = (await (await request.get('/')).text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    const cases = {
      swap: t('swap.result.unreadable'),
      add: t('pool.result.unreadable'),
      remove: t('pool.result.unreadable'),
    };
    for (const state of Object.keys(cases)) {
      const isPool = state !== 'swap';
      const workspace = isPool ? 'pool-workspace' : 'swap-workspace';
      const card = isPool ? 'card swap-card pool-card' : 'card swap-card';
      const markup = readFileSync(join(dir, state + '.html'), 'utf8');
      await page.route('**/receipt-preview-' + state, route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main"><div class="trade-workspace ${workspace}"><section class="${card}">${markup}</section></div></main></body></html>`,
      }));
    }
    for (const scale of [1, 2]) {
      if (scale === 2) await enlarge(page, 2, false, true);
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [state, message] of Object.entries(cases)) {
          await page.goto('/receipt-preview-' + state);
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const status = page.locator('.tracker-status[role="status"]');
          const notice = status.getByText(message, { exact: true });
          await expect(status).toHaveAttribute('aria-live', 'polite');
          await notice.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expectUncovered(notice);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          expect(await notice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          await info.attach(`receipt-${state}-${width}-${scale}x.png`, {
            body: await status.screenshot({ animations: 'disabled' }), contentType: 'image/png',
          });
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
