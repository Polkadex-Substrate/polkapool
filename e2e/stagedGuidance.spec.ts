// #225. Render the simulated workspaces with the production styles.
// No app scripts or wallet connections in these static captures.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

test('Staged guidance before and after a simulated swap or transfer', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'stage-preview');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/ui/bridgeScreens.test.tsx', 'test/ui/routeScreens.test.tsx',
      '-t', 'move in requires an explicit review|swap then move requires finalized actual proceeds|starting a staged swap handles pending|Move action alert|a restored swap proven absent|a missing swap runtime capability'], {
      env: { ...process.env, POLKAPOOL_STAGED_PREVIEWS: dir }, timeout: 60_000,
    });
    const styles = (await (await request.get('/')).text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    const cases = {
      swapUnavailable: [t('swap.unavailable.main'), t('swap.unavailable.second')],
      swapExpired: [t('move.swapNotIncluded')],
      swapPending: [t('move.swapPending')],
      invalid: [t('move.invalid')],
      nativeFeeUnavailable: [t('move.nativeFeeUnavailable')],
      failed: [t('move.failed')],
      notSent: [t('move.notSent')],
      arrived: [t('move.continueSwap')],
      in: [t('move.arrivedForSwap')],
      out: [t('move.swapThenMove'), t('move.continuePending')],
      complete: [t('move.swapThenMove'), t('move.continueMove')],
    };
    for (const state of Object.keys(cases)) {
      const markup = readFileSync(join(dir, state + '.html'), 'utf8');
      await page.route('**/stage-' + state, route => route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main">${markup}</main></body></html>`,
      }));
    }
    for (const scale of [1, 2]) {
      if (scale === 2) await enlarge(page, 2, false, true);
      for (const [state, labels] of Object.entries(cases)) {
        await page.goto('/stage-' + state);
        for (const width of [320, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const card = page.locator(state === 'swapUnavailable' ? '.swap-card' : '.move-card');
          for (const field of await card.locator('.move-token-field').all()) {
            expect(await field.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          }
          expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          for (const label of labels) {
            const target = card.getByText(label, { exact: true });
            await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
            await expectUncovered(target);
          }
          await info.attach(`stage-${state}-${width}-${scale}x.png`, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
        }
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
