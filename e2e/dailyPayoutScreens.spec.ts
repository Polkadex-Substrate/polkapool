// Static design evidence for #182 while the rollout flag is off. Capture
// the real component test's four states with the built CSS and fonts.
// No app JavaScript, live RPC, wallet, keys or real transaction in this page.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { t } from '../src/copy/en.ts';

async function checkStepNumbers(steps: Locator, context: string) {
  // Outside markers are absent from list item rectangles. Reserve
  // room for each number and a space, even when the steps wrap.
  await expect(steps.locator('li')).toHaveCount(2);
  const crowded = await steps.evaluate(list => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const items = Array.from(list.children);
    return items.flatMap((item, index) => {
      const box = item.getBoundingClientRect();
      const prev = items[index - 1]?.getBoundingClientRect();
      const edge = prev && prev.bottom > box.top ? prev.right : list.getBoundingClientRect().left;
      ctx.font = getComputedStyle(item).font;
      const needed = ctx.measureText(`${index + 1}. `).width;
      return box.left - edge >= needed ? [] : [{ step: index + 1, gap: box.left - edge, needed }];
    });
  });
  expect.soft(crowded, context).toEqual([]);
}

test('daily payout design, simulated review and three refusals', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'payout-preview');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/ui/dailyPayout.test.tsx', '-t', 'visible daily limit'], {
      env: { ...process.env, POLKAPOOL_PAYOUT_PREVIEWS: dir }, timeout: 60_000,
    });
    const html = await (await request.get('/')).text();
    const styles = html.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    for (const state of ['review', 'exceeded', 'exhausted', 'unavailable'] as const) {
      const markup = readFileSync(join(dir, state + '.html'), 'utf8');
      const path = '/payout-design-' + state;
      await page.route('**' + path, route => route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main">${markup}</main></body></html>`,
      }));
      const message = state === 'review' ? t('move.dailyRemaining', { left: '1.2 tUSDT' })
        : state === 'exceeded' ? t('move.dailyExceeded', { left: '0.5 tUSDT' })
        : state === 'exhausted' ? t('move.dailyExhausted', { left: '0 tUSDT' }) : t('move.dailyUnavailable');
      // The enlarged review is covered separately in saleAndLimits.spec.ts.
      for (const scale of state === 'review' ? [1] : [1, 2]) {
        if (scale === 2) await enlarge(page, 2, false, true);
        await page.goto(path);
        for (const width of [320, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const note = page.getByText(message, { exact: true });
          await note.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expect(note).toBeInViewport({ ratio: 1 });
          if (state !== 'review') {
            await expectUncovered(note);
            const details = page.locator('.move-details > summary');
            await details.click();
            await checkStepNumbers(page.locator('.move-steps'), `${state} ${width}px at ${scale}x`);
            await details.click();
            await note.scrollIntoViewIfNeeded();
            await expectUncovered(note);
            expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
          }
          const region = page.locator(state === 'review' ? '.sheet' : '.move-card');
          if (state !== 'review' && width === 1280) expect((await region.boundingBox())!.width).toBe(760);
          expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          await info.attach(`daily-${state}-${width}${scale === 2 ? '-2x' : ''}.png`, { body: await page.screenshot({ animations: 'disabled', fullPage: true }), contentType: 'image/png' });
        }
        if (scale === 2) await page.unroute('**/*.css');
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
