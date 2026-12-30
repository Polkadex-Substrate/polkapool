// #225. Render simulated sale, route and Move warnings with the built styles. Leave the release flags off.
// The browser loads static markup only, with no wallet or application script.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test('Sale, route and Move warnings stay readable at both sizes and text scales', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'sale-refusals');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', 'test/ui/sellScreens.test.tsx', 'test/ui/bridgeScreens.test.tsx', 'test/ui/moveSafetyScreens.test.tsx',
      '-t', 'sale refusal for|UI-22 Move: Enter does what|Move network refusal for|an unknown Move outcome|an amount too small to arrive|an unknown leftover says',
    ], { env: { ...process.env, POLKAPOOL_STAGED_PREVIEWS: dir }, timeout: 60_000 });
    const styles = (await (await request.get('/')).text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    const cases = {
      leftover: t('move.sell.leftoverUnknown', { token: 'tUSDT' }),
      impact: t('move.sellImpact', { percent: '0.01' }),
      small: t('move.sellTooSmall', { chain: 'Sepolia' }),
      price: t('move.priceCheck'),
      route: t('move.routeUnchecked'),
      paused: t('move.paused'),
      unknown: t('move.unknown'),
      minimum: t('move.roundsToZero', { chain: 'Sepolia', min: '0.000001 tUSDT' }),
      upgrade: t('move.releaseRequired'),
      rpc: t('move.rpc'),
      mismatch: t('move.routeMismatch'),
      unavailable: t('move.unavailable'),
    };
    for (const state of Object.keys(cases)) {
      const markup = readFileSync(join(dir, state + '.html'), 'utf8');
      await page.route('**/sale-preview-' + state, route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main">${markup}</main></body></html>`,
      }));
    }
    for (const scale of [1, 2]) {
      if (scale === 2) await enlarge(page, 2, false, true);
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [state, message] of Object.entries(cases)) {
          await page.goto('/sale-preview-' + state);
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const notice = state === 'leftover' ? page.getByText(message, { exact: true })
            : page.getByRole('alert').filter({ hasText: message });
          await expect(notice).toHaveText(message);
          await notice.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expectUncovered(notice);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          expect(await notice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          await info.attach(`sale-${state}-${width}-${scale}x.png`, {
            body: await notice.screenshot({ animations: 'disabled' }), contentType: 'image/png',
          });
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
