// Real production client and metadata; no live network or wallet approvals.
import { fileURLToPath } from 'node:url';
import { Metadata, TypeRegistry } from '@polkadot/types';
import AxeBuilder from '@axe-core/playwright';
import { COPY } from '../src/copy/en.ts';
import { createRpcHandler, loadFixture, type ChainFixture } from './support/fakeChain.ts';
import { connection, cspViolations, expect, open, test } from './support/fixtures.ts';

test('unsupported runtime stays connected, explains approvals, and recovers after reload on mobile', async ({ page, chain, watch }) => {
  const supported = loadFixture(fileURLToPath(new URL('../', import.meta.url)));
  const registry = new TypeRegistry();
  const json = new Metadata(registry, supported.metadataAtVersion['16'] as `0x${string}`).toJSON() as any;
  json.metadata.v16.extrinsic.transactionExtensions.find((e: any) => e.identifier === 'CheckNonce').identifier = 'CheckFutureNonce';
  const metadata = new Metadata(registry, json).toHex();
  let fixture: ChainFixture = { ...supported, metadata, metadataAtVersion: { ...supported.metadataAtVersion, '16': metadata } };
  const requests: string[] = [];
  chain.attach = (send) => {
    const rpc = createRpcHandler(fixture);
    return { message(text) { requests.push(JSON.parse(text).method); rpc(text).forEach(send); }, close() {} };
  };
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '/', COPY['nav.swap']);
  const notice = page.getByRole('alert', { name: COPY['runtime.approvals'] });
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await expect(notice).toContainText(COPY['runtime.approvalsUnavailable']);
  await page.getByText(COPY['route.group'], { exact: true }).click();
  const choices = page.locator('.guided-routes').getByRole('radio');
  await expect(choices).toHaveCount(2);
  for (const choice of await choices.all()) {
    await expect(choice).toBeDisabled();
    await expect(choice).toHaveAccessibleDescription(new RegExp(`${COPY['route.closed']} ${COPY['move.noSigning']}$`));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  const nav = page.getByRole('navigation', { name: COPY['nav.main'] });
  await nav.getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByRole('heading', { name: COPY['nav.activity'], level: 1 })).toBeVisible();
  await expect(notice).toBeVisible();
  fixture = supported;
  // UI-5: the Reload button is a sibling of the alert (the alert is only the text), in the same strip.
  await expect(notice.getByRole('button')).toHaveCount(0);
  await page.locator('.strip').filter({ has: notice }).getByRole('button', { name: COPY['move.reloadPage'] }).click();
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { name: COPY['nav.activity'], level: 1 })).toBeVisible();
  expect(requests).not.toContain('author_submitAndWatchExtrinsic');
  expect(watch.consoleErrors).toEqual([]); expect(watch.pageErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});
