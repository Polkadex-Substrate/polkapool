// Exercise the actual client deadline with a held metadata reply, not a UI override.
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { createRpcHandler, loadFixture } from './support/fakeChain.ts';
import { connection, cspViolations, expect, open, test } from './support/fixtures.ts';

for (const recovery of ['late metadata', 'reload'] as const) {
  test(`a stalled runtime update recovers through ${recovery} and keeps navigation usable`, async ({ page, chain, watch }) => {
    const raw = loadFixture(fileURLToPath(new URL('../', import.meta.url)));
    const fixture = { ...raw, metadata: raw.metadataAtVersion['16']! };
    const requests: string[] = [];
    // Simulate an upgrade notice using the same metadata, without claiming a 395 capture.
    expect(raw.specVersion).toBe(394);
    let spec = raw.specVersion, holding = true;
    let announce!: () => void, release!: () => void;
    chain.attach = (send) => {
      const rpc = createRpcHandler(fixture);
      return {
        message(text) {
          const request = JSON.parse(text);
          requests.push(request.method);
          const replies = rpc(text);
          if (request.method === 'state_getMetadata' && holding) { release = () => replies.forEach(send); return; }
          for (const reply of replies) {
            const message = JSON.parse(reply);
            if (request.method === 'state_getRuntimeVersion') message.result.specVersion = spec;
            if (message.method === 'state_runtimeVersion') {
              message.params.result.specVersion = spec;
              announce = () => { spec = raw.specVersion + 1; send(JSON.stringify({ ...message, params: { ...message.params, result: { ...message.params.result, specVersion: spec } } })); };
            }
            send(JSON.stringify(message));
          }
        },
        close() {},
      };
    };
    await page.clock.install();
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const row = page.getByRole('status', { name: COPY['status.row.runtimeCheck'] });
    await expect(row).toHaveText(COPY['status.runtime.supported']);
    await page.evaluate(() => localStorage.setItem('m17-reload-check', 'retained'));
    announce();
    await expect(row).toHaveText(COPY['runtime.checking']);
    await expect.poll(() => typeof release).toBe('function');
    await page.clock.fastForward(30_001);
    const notice = page.getByRole('alert', { name: COPY['runtime.approvals'] });
    await expect(row).toHaveText(COPY['runtime.updateDelayed']);
    await expect(notice).toContainText(COPY['runtime.updateDelayed']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
    await nav.getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await expect(page.getByRole('heading', { name: COPY['nav.activity'], level: 1 })).toBeVisible();
    holding = false;
    if (recovery === 'late metadata') release();
    else {
      // UI-5: the Reload button is a sibling of the alert, in the same strip.
      await expect(notice.getByRole('button')).toHaveCount(0);
      await page.locator('.strip').filter({ has: notice }).getByRole('button', { name: COPY['move.reloadPage'] }).click();
    }
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('heading', { name: COPY['nav.activity'], level: 1 })).toBeVisible();
    await nav.getByRole('link', { name: COPY['nav.status'], exact: true }).click();
    await expect(row).toHaveText(COPY['status.runtime.supported']);
    expect(await page.evaluate(() => localStorage.getItem('m17-reload-check'))).toBe('retained');
    expect(requests).not.toContain('author_submitAndWatchExtrinsic');
    expect(watch.consoleErrors).toEqual([]); expect(watch.pageErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}
