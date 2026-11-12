import { fileURLToPath } from 'node:url';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { expect, test } from './support/flowFixtures.ts';
import { loadFixture } from './support/fakeChain.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

// Capabilities allow the tab to open; no wallet or transaction is requested.
test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

test('retrying a missing bridge controller retains main focus and leaves local swaps reachable', async ({ page, wallet, node, watch }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route(/\/assets\/controller-[^/]+\.js$/, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Gone' }));
  await page.goto('/');
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(COPY['move.loadFailed']);
  const retry = page.getByRole('button', { name: COPY['move.retryLoad'], exact: true });
  await retry.focus(); await page.keyboard.press('Enter');
  // Failed dynamic imports may remain cached. Recovery must remain navigable.
  await expect(page.getByRole('alert')).toHaveText(COPY['move.loadFailed']);
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('Tab');
  const local = page.getByRole('button', { name: COPY['move.local'], exact: true });
  await expect(local).toBeFocused(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: COPY['nav.swap'], exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});
