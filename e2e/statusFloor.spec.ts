// DECISIONS 266 in Chromium: two pages of one browser share the status floor in IndexedDB. Page A's read is still on
// the way when page B commits a signed halt. A's late answer, the older open file, is refused as a rollback, and a
// reload of A keeps the halt. localStorage is cleared before each of A's reads, so only IndexedDB carries the floor.
import { COPY } from '../src/copy/en.ts';
import { TESTNET } from '../src/config/networks.ts';
import { bodyFromIntent, loadPrivateKey, signBody, statusFileText } from '../scripts/release/lib/status.ts';
import { PEMS_ENV } from './support/constants.ts';
import { expect, open, test, wire } from './support/fixtures.ts';

const STATUS_URL = new URL(TESTNET.status.url).href;
// Sequences count up from the release's testnet minSeq (DECISIONS 264, review M1), so raising it needs no edit here.
const BASE = TESTNET.status.minSeq;

/** A status file signed with two of the three test keys: everything open, or a halt. */
function signed(sequence: number, opened: boolean): string {
  const body = bodyFromIntent({ network: TESTNET.id, sequence, issuedAt: Math.floor(Date.now() / 1000) - 60,
    swapsOpen: opened, poolOpen: opened, moveOpen: opened, message: opened ? null : 'investigating' });
  const keys = (JSON.parse(process.env[PEMS_ENV] ?? '[]') as string[]).slice(0, 2).map((pem) => {
    const k = loadPrivateKey(pem, null);
    if (!k.ok) throw new Error(`test key unreadable: ${k.error}`);
    return k.value;
  });
  return statusFileText({ body, sigs: keys.map((k) => signBody(body, k)).map((s) => ({ key: s.key, sig: s.sig })) });
}
const serve = (text: string) => ({ status: 200, body: text,
  headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'content-type': 'application/json' } });

test('a late answer in one page is refused against the halt another page committed, and a reload keeps the halt', async ({ page, chain, statusHost, watch }) => {
  let arrived!: () => void, release!: () => void;
  const asked = new Promise<void>((r) => { arrived = r; }), held = new Promise<void>((r) => { release = r; });
  await page.route(STATUS_URL, async (route) => { arrived(); await held; await route.fulfill(serve(signed(BASE + 1, true))); });
  await open(page, '/status', COPY['nav.status']);
  await asked;
  const other = await page.context().newPage();
  await wire(other, chain, statusHost, watch);
  await other.route(STATUS_URL, (route) => route.fulfill(serve(signed(BASE + 2, false))));
  await open(other, '/status', COPY['nav.status']);
  await expect(other.locator('[data-row="file"]')).toContainText(COPY['status.mode.halt']);
  await page.evaluate(() => { localStorage.clear(); });
  release();
  const file = page.locator('[data-row="file"]');
  await expect(file).toContainText(COPY['status.file.unverified.rollback']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await expect(file).toContainText(COPY['status.file.unverified.rollback']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
});

test('a signed dispute stays closed after reload until a higher sequence arrives', async ({ page }) => {
  const initial = signed(BASE + 3, true);
  let served = initial;
  await page.route(STATUS_URL, (route) => route.fulfill(serve(served)));
  await open(page, '/status', COPY['nav.status']);
  const gate = page.locator('[data-status-gate]');
  await expect(gate).toContainText(COPY['status.newOps.on']);

  served = signed(BASE + 3, false);
  await page.reload();
  const file = page.locator('[data-row="file"]');
  await expect(file).toContainText(COPY['status.file.unverified.rollback']);
  served = initial;
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(file).toContainText(COPY['status.file.unverified.rollback']);
  await expect(gate).toContainText(COPY['status.newOps.off']);

  served = signed(BASE + 4, true);
  await page.reload();
  await expect(gate).toContainText(COPY['status.newOps.on']);
});

// Second reviewer on #143: a browser that cannot read IndexedDB cannot swap, and the Status page says why.
test('a browser without IndexedDB keeps new operations off, and the Status page says why', async ({ page, watch }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { get: () => undefined, configurable: true }); });
  await open(page, '/status', COPY['nav.status']);
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.storage']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
});
