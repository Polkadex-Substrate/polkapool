// #225. Render simulated reviews with the built styles. Leave the release flags off.
// The browser loads static markup only, with no wallet or application script.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test('Sale amounts and Move limits in simulated reviews', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'move-review');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', 'test/ui/sellScreens.test.tsx',
      'test/ui/moveSafetyScreens.test.tsx', 'test/ui/dailyPayout.test.tsx',
      '-t', 'one reviewed approval|outbound review shows|visible daily limit and reset time, review',
    ], { env: { ...process.env, POLKAPOOL_PAYOUT_PREVIEWS: dir }, timeout: 60_000 });
    const styles = (await (await request.get('/')).text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    const cases = {
      sale: [t('move.sell.arrivesAtLeast', { chain: 'Sepolia' }), t('move.sell.staysAbout'), t('move.sell.protection')],
      rounding: [t('move.roundedFrom', { typed: '1.0000001 tUSDT' })],
      review: [t('move.dailyRemaining', { left: '1.2 tUSDT' }), t('move.capNote', { cap: '2500 tUSDT' })],
    };
    for (const state of Object.keys(cases)) {
      const markup = readFileSync(join(dir, state + '.html'), 'utf8');
      await page.route('**/move-preview-' + state, route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main">${markup}</main></body></html>`,
      }));
    }
    for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
      await page.setViewportSize({ width, height: 900 });
      if (scale === 2) await enlarge(page, 2, false, true);
      for (const [state, labels] of Object.entries(cases)) {
        await page.goto('/move-preview-' + state);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        for (const [index, label] of labels.entries()) {
          const text = dialog.getByText(label, { exact: true });
          const target = state === 'sale' ? text.locator('..') : text;
          await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expectUncovered(target);
          await info.attach(`${state}-${index}-${width}px-${scale}x`, {
            body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
          });
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
