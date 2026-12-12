// Static design evidence for #182 while the rollout flag is off. Capture
// the real component test's four states with the built CSS and fonts.
// No app JavaScript, live RPC, wallet, keys or real transaction in this page.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';

test('daily payout design, simulated review and three refusals', async ({ page, request }, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'payout-preview-'));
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
      await page.goto(path);
      const message = state === 'review' ? t('move.dailyRemaining', { left: '1.2 tUSDT' })
        : state === 'exceeded' ? t('move.dailyExceeded', { left: '0.5 tUSDT' })
        : state === 'exhausted' ? t('move.dailyExhausted', { left: '0 tUSDT' }) : t('move.dailyUnavailable');
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const note = page.getByText(message, { exact: true });
        await note.scrollIntoViewIfNeeded();
        await expect(note).toBeInViewport({ ratio: 1 });
        const region = page.locator(state === 'review' ? '.sheet' : '.move-card');
        if (state !== 'review' && width === 1280) expect((await region.boundingBox())!.width).toBe(760);
        expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await info.attach(`daily-${state}-${width}.png`, { body: await page.screenshot({ animations: 'disabled', fullPage: true }), contentType: 'image/png' });
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
