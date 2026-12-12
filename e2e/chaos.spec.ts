// Chaos drills (LLD 9.5): each fault is injected at the network edge of a real
// browser, and the test checks what a user sees. Recovery views (Pool, Activity,
// Status) must stay reachable in every one of them.
import { TESTNET } from '../src/config/networks.ts';
import { COPY } from '../src/copy/en.ts';
import { connection, expect, open, test } from './support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { StatusScenario } from './support/status.ts';

const CONNECT_DEADLINE_MS = 60_000;

/** Pool, Activity and Status each still open and show their heading. */
async function recoveryViewsReachable(page: Page): Promise<void> {
  for (const [hash, heading] of [['/pool', COPY['nav.pool']], ['/activity', COPY['nav.activity']], ['/status', COPY['nav.status']]] as const) {
    await open(page, hash, heading);
  }
}

test.describe('Polkadex RPC unreachable', () => {
  test('says Offline, never an endless Connecting, and the other views still open', async ({ page, chain }) => {
    chain.mode = 'refuse';
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.offline'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
    await expect(connection(page, COPY['network.connection.connecting'])).toHaveCount(0);
    await expect(page.getByText(COPY['conn.offline']).first()).toBeVisible();
    await recoveryViewsReachable(page);
  });

  test('a node that accepts the socket but never answers also ends in Offline, not a spinner', async ({ page, chain }) => {
    chain.mode = 'silent';
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.offline'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
    await expect(connection(page, COPY['network.connection.connecting'])).toHaveCount(0);
  });

  test('comes back by itself once the node is reachable again', async ({ page, chain }) => {
    chain.mode = 'refuse';
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.offline'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
    chain.mode = 'ok';
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
  });
});

test.describe('RPC answers for another chain (wrong genesis)', () => {
  test('refuses it: Wrong network, with the reason on the Status page', async ({ page, chain }) => {
    chain.mode = 'wrongGenesis';
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.wrongNetwork'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
    await expect(connection(page, COPY['network.connection.connected'])).toHaveCount(0);
    await expect(page.getByText(COPY['conn.wrongNetwork']).first()).toBeVisible();
    await expect(page.getByText(COPY['status.error.wrongNetwork']).first()).toBeVisible();
    await recoveryViewsReachable(page);
  });
});

test.describe('signed status file', () => {
  test('oversized downloads keep new operations off and the release unavailable at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route(TESTNET.status.url, route => route.fulfill({
      headers: { 'access-control-allow-origin': '*' }, json: { body: '€'.repeat(12_000), sigs: [] },
    }));
    await page.route('**/release-manifest.json', route => route.fulfill({
      json: { v: 1, network: TESTNET.id, commit: 'abcdef0', filesDigest: 'a'.repeat(64), files: ['€'.repeat(90_000)] },
    }));
    await open(page, '/status', COPY['nav.status']);
    await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.unreachable']);
    await expect(page.getByText(COPY['status.newOps.off']).first()).toBeVisible();
    await expect(page.getByText(COPY['status.release.missing'])).toBeVisible();
    await recoveryViewsReachable(page);
  });

  test('control: a valid file signed by two of the three keys switches new swaps on', async ({ page, statusHost }) => {
    statusHost.scenario = 'valid';
    await open(page, '/status', COPY['nav.status']);
    await expect(page.getByText(COPY['status.newOps.on']).first()).toBeVisible();
  });
  // DECISIONS 262: a file signed before the change carries expiresAt. Past that time, new swaps stay on.
  test('a file signed before the change, its expiresAt passed, still switches new swaps on', async ({ page, statusHost }) => {
    statusHost.scenario = 'legacyExpired';
    await open(page, '/status', COPY['nav.status']);
    await expect(page.getByText(COPY['status.newOps.on']).first()).toBeVisible();
  });

  const OFF: Array<[StatusScenario, string]> = [
    ['halt', 'a validly signed halt'],
    ['missing', 'the file is missing (404)'],
    ['unreachable', 'the status host cannot be reached'],
    ['badSignature', 'the signatures do not verify'],
    ['oneSignature', 'only one of the three keys signed'],
    ['wrongNetwork', 'the file is for the other network'],
  ];
  for (const [scenario, why] of OFF) {
    test(`new swaps stay off and recovery views stay reachable when ${why}`, async ({ page, statusHost }) => {
      statusHost.scenario = scenario;
      await open(page, '/status', COPY['nav.status']);
      await expect(page.getByText(COPY['status.newOps.off']).first()).toBeVisible();
      await expect(page.getByText(COPY['status.newOps.on'])).toHaveCount(0);
      await recoveryViewsReachable(page);
    });
  }
});

test.describe('RPC drops in the middle of a session', () => {
  test('shows Reconnecting while the node is gone, keeps the views usable, and reconnects without a reload', async ({ page, chain }) => {
    await open(page, '/status', COPY['nav.status']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    chain.mode = 'refuse';
    chain.drop();
    await expect(connection(page, COPY['network.connection.reconnecting'])).toBeVisible({ timeout: 30_000 });
    await recoveryViewsReachable(page);
    chain.mode = 'ok';
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible({ timeout: CONNECT_DEADLINE_MS });
  });
});
