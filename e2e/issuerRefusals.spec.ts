// #225. Static previews of the mounted form with mocked issuer responses.
// The production configuration does not enable this check on testnet.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { t } from '../src/copy/en.ts';
import { enlarge } from './support/enlarge.ts';

test('issuer refusals at both widths with normal and doubled text', async ({ page, request }, info) => {
  const dir = join(process.cwd(), 'test-results', 'issuer-preview');
  mkdirSync(dir, { recursive: true });
  try {
    execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'test/ui/issuerRefusals.test.tsx'], {
      env: { ...process.env, POLKAPOOL_PAYOUT_PREVIEWS: dir }, timeout: 60_000,
    });
    const styles = (await (await request.get('/')).text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g);
    expect(styles?.length).toBeGreaterThan(0);
    for (const scale of [1, 2]) {
      if (scale === 2) await enlarge(page, scale, false, true);
      for (const key of ['move.senderListed', 'move.recipientListed', 'move.contractListed', 'move.blockListUnavailable'] as const) {
        const markup = readFileSync(join(dir, key + '.html'), 'utf8');
        const path = '/issuer-' + scale + '-' + key;
        await page.route('**' + path, route => route.fulfill({ contentType: 'text/html',
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8">${styles!.join('')}</head><body><main class="main">${markup}</main></body></html>`,
        }));
        await page.goto(path);
        for (const width of [320, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const alert = page.getByRole('alert').filter({ hasText: t(key, { chain: 'Sepolia' }) });
          await alert.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expect(alert).toBeInViewport({ ratio: 1 });
          expect(await alert.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
          await info.attach(`${key}-${width}-${scale}x.png`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
        }
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
