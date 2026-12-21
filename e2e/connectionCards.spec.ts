// #225. Hold the first connection until both viewport captures are ready.
import type { Page, TestInfo } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { test } from './support/disconnected.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, cspViolations, expect, test as startupTest } from './support/fixtures.ts';
import { walletChunk } from './support/walletChunk.ts';
import { expectUncovered } from './support/screenVisibility.ts';

type Card = 'swap' | 'pool';
type LineState = 'connecting' | 'offline' | 'wrongNetwork' | 'preparing';

function connectionLine(page: Page) {
  return page.locator('.conn-line[role="status"][aria-live="polite"]');
}

async function capture(page: Page, info: TestInfo, card: Card, scale: number, state: LineState) {
  const line = connectionLine(page);
  await expect(line).toHaveText(COPY[`conn.${state}`]);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await line.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expectUncovered(line);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await info.attach(`connection-${card}-${state}-${width}-${scale}x.png`, {
      body: await line.screenshot({ animations: 'disabled' }), contentType: 'image/png',
    });
    expect(await line.innerText()).toBe(COPY[`conn.${state}`]);
  }
}

for (const card of ['swap', 'pool'] as const) for (const scale of [1, 2]) {
  test(`${card} explains connection and retry at ${scale}x text`, async ({ page, chain, watch }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    chain.mode = 'refuse';
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/assets\/client-[^/]+\.js$/, async route => {
      await gate;
      await route.continue();
    });
    try {
      await page.goto(card === 'pool' ? '/pool' : '/');
      await expect(page.getByRole('heading', { level: 1, name: COPY[`nav.${card}`], exact: true })).toBeVisible();
      await capture(page, info, card, scale, 'connecting');
      expect(chain.connections).toBe(0);
    } finally {
      release();
    }
    await expect(connection(page, COPY['network.connection.offline'])).toBeVisible({ timeout: 60_000 });
    await capture(page, info, card, scale, 'offline');
    chain.mode = 'ok';
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: 60_000 });
    await expect(connectionLine(page)).toHaveCount(0);
    // A drop on an open form uses the same message beside the action.
    const issue = page.locator(`#${card}-issue`);
    await page.locator(card === 'swap' ? '#swap-pay' : '#pool-add-PDEX').fill('0');
    await expect(issue).toHaveText(COPY['err.zeroAmount.main']);
    chain.mode = 'refuse';
    chain.drop();
    await expect(connection(page, COPY['network.connection.reconnecting'])).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(card === 'swap' ? '.swap-form .btn-cta' : 'form .btn-cta')).toBeDisabled();
    await expect(issue.getByText(COPY['conn.offline'], { exact: true })).toBeVisible();
    chain.mode = 'ok';
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: 60_000 });
    await expect(issue).toHaveText(COPY['err.zeroAmount.main']);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}

for (const scale of [1, 2]) {
  test(`Status explains a failed session import at ${scale}x text`, async ({ page }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    await page.route(/\/assets\/swapSession-[^/]+\.js$/, route => route.abort('failed'));
    await page.goto('/status');
    await expect(connection(page, COPY['network.connection.offline'])).toBeVisible();
    const row = page.locator('.status-row').filter({ has: page.getByText(COPY['status.row.connection'], { exact: true }) });
    const error = page.locator('.status-error');
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const [name, target] of [['import', row], ['error', error]] as const) {
        await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(target);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await info.attach(`connection-status-${name}-${width}-${scale}x.png`, {
          body: await target.screenshot({ animations: 'disabled' }), contentType: 'image/png',
        });
      }
    }
    expect.soft(await row.locator('dd').innerText()).toBe(COPY['network.connection.offline']);
    expect(await error.innerText()).toBe('The swap engine could not load. Reload the page.');
  });
}

// Use the startup fixture here. The stateful pool fixture serves its own genesis.
for (const card of ['swap', 'pool'] as const) for (const scale of [1, 2]) {
  startupTest(`${card} rejects the wrong network before preparing the form at ${scale}x text`, async ({ page, chain, watch }, info) => {
    if (scale > 1) await enlarge(page, scale, false, true);
    chain.mode = 'wrongGenesis';
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(await walletChunk(page), async route => {
      await gate;
      await route.continue();
    });
    const amount = page.locator(card === 'swap' ? '#swap-pay' : '#pool-add-PDEX');
    try {
      await page.goto(card === 'pool' ? '/pool' : '/');
      await expect(page.getByRole('heading', { level: 1, name: COPY[`nav.${card}`], exact: true })).toBeVisible();
      await expect(connection(page, COPY['network.connection.wrongNetwork'])).toBeVisible({ timeout: 60_000 });
      await capture(page, info, card, scale, 'wrongNetwork');
      await expect(amount).toHaveCount(0);
      chain.mode = 'ok';
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: 60_000 });
      await capture(page, info, card, scale, 'preparing');
      await expect(amount).toHaveCount(0);
    } finally {
      release();
    }
    await expect(amount).toBeVisible();
    await expect(connectionLine(page)).toHaveCount(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });
}
