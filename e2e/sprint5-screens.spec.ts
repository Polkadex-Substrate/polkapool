// Fidelity screens for the Sprint 5b UX review (cto-team/plans/2026-11-18-polkapool-sprint5-ux.md, section 14).
// Not a regression test: it saves PNGs for the designer when explicitly enabled. Run it on a machine with Chromium:
//   SPRINT5_SCREENS=1 SCREENS_DIR=<dir> npx playwright test e2e/sprint5-screens.spec.ts
// Dark theme, two widths (1280 and 320). Keyboard only: every control is reached with locator.focus() and acted on
// with page.keyboard.press(), never .click(), so :focus-visible is on and the focus ring is in the picture.
// Each screen is saved as the viewport (fullPage false) and, beside it, the full page (-full) when the page is taller.
import { failWalletChunk } from './support/walletChunk.ts';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { COPY, t } from '../src/copy/en.ts';
import storage from '../test/fixtures/storage-394.json' with { type: 'json' };
import { mockSepolia } from './support/mockSepolia.ts';
import { activityKey } from '../src/core/activity/activity.ts';
import { TYPEAHEAD_ACCOUNTS } from './support/walletTypeaheadAccounts.ts';
import { shortAddress } from '../src/features/swap/format.ts';
import { journeyKey, movesKey } from '../src/features/bridge/shared.ts';
import { bridgeAddressFixture } from './support/bridgeAddressFixture.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';
import { confirmByKeyboard, KEYBOARD_TRANSACTIONS } from './support/keyboardTransaction.ts';
import { showWalletMinimum } from './support/walletMinimum.ts';
import { showWalletTypeahead } from './support/walletTypeahead.ts';
import { showKeptActivity } from './support/activityKept.ts';
import { directionButton } from './support/direction.ts';

const ENABLED = process.env.SPRINT5_SCREENS === '1';
const DIR = process.env.SCREENS_DIR ?? '';
test.skip(!ENABLED, 'Sprint 5b screens are saved only on request: SPRINT5_SCREENS=1 SCREENS_DIR=<dir>');
const withMoves = recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url))));
const WIDTHS = [1280, 320] as const;

test.beforeAll(() => {
  if (!DIR) throw new Error('SCREENS_DIR is not set: say where the PNGs go');
  mkdirSync(DIR, { recursive: true });
});

/** Saves the page as it stands at both widths: the viewport, and the full page beside it. The state is kept. */
async function shoot(page: Page, n: number, route: string, state: string, widths: readonly number[] = WIDTHS): Promise<void> {
  const keep = page.viewportSize() ?? { width: 1280, height: 800 };
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    // The viewport file must show the focus ring, which the resize can scroll away (fidelity S2).
    const activityFocus = state === 'show-more-row-51' || state === 'dismiss-keep' || state === 'remove-next-row';
    const center = n === 11 || n === 14 || n === 15 || activityFocus || state === 'keyboard-tracker' || state === 'copied' || state === 'copied-after-6s';
    await page.evaluate(center => document.activeElement?.scrollIntoView({ block: center ? 'center' : 'nearest' }), center);
    if (activityFocus) {
      const target = state === 'dismiss-keep'
        ? page.getByRole('button', { name: COPY['activity.dismissNo'] })
        : page.locator('ul.activity > li').nth(state === 'show-more-row-51' ? 50 : 0);
      await expect(target).toBeFocused();
      await expect(target).toHaveCSS('outline-style', 'solid');
      const clearance = await target.evaluate(el => {
        const box = el.getBoundingClientRect(), style = getComputedStyle(el);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return Math.min(box.top, box.left, innerWidth - box.right, innerHeight - box.bottom) - ring;
      });
      expect(clearance, `${state} at ${width} must show the entire focus ring`).toBeGreaterThanOrEqual(0);
      await expectUncovered(target);
    }
    if (n === 15) {
      const title = page.getByRole('heading', { level: 1 });
      await expect(title).toHaveCount(1);
      await expect(title).toHaveAccessibleName('Buy PDEX with tUSDT on Sepolia');
      const receive = page.locator('#swap-receive');
      await expect(receive).toHaveValue(/^1[.]\d{6}$/);
      expect(await receive.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Show all six quoted decimals').toBe(true);
      const swap = page.getByRole('heading', { level: 2, name: COPY['nav.swap'], exact: true });
      await expect(swap).toBeFocused();
      await expectUncovered(swap);
      expect(await swap.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none')).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    if (n === 14) {
      const field = page.getByRole('textbox', { name: COPY['move.recoverHash'] });
      const focus = state === 'other-account' ? page.getByRole('button', { name: COPY['move.back'], exact: true }) : field;
      // Keep the focused Back button and the disabled field in the same phone viewport.
      const action = page.getByRole('button', { name: state === 'checking' ? COPY['move.check.action'] : COPY['move.recover'], exact: true });
      if (state === 'other-account') await action.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      await expect(focus).toBeFocused();
      await expectUncovered(focus);
      if (state === 'other-account') await expectUncovered(field);
      await expectUncovered(action);
    }
    if (state === 'copied') await expectUncovered(page.getByText(COPY['activity.copied'], { exact: true }));
    if (state === 'keyboard-tracker') await expectUncovered(page.locator('.tracker-title:focus-visible'));
    if (state === 'empty-disconnected' && width === 320) {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const form = page.locator('.swap-form');
      // Centre the workspace so both tokens, Details and the action fit in the viewport capture.
      await page.locator('.swap-workspace').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(page.locator('.move-tabs'));
      await expectUncovered(form.locator('.panels'));
      await expectUncovered(form.locator('.details-row summary'));
      await expectUncovered(form.locator('.btn-cta'));
      await expectUncovered(form.locator('#swap-next-step'));
    }
    // No sideways scroll at 320 (WCAG reflow).
    if (width === 320) expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: join(DIR, `${n}-${route}-${state}-${width}.png`), fullPage: false, animations: 'disabled' });
    if (n === 15 || (state === 'empty-disconnected' && width === 320)) {
      // Chromium paints fixed elements at the current offset in a full-page image.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
    }
    if (state === 'empty-disconnected' && width === 320) {
      expect(await page.evaluate(() => window.scrollY), 'keep the hidden skip link above the full page').toBe(0);
      await expectUncovered(page.locator('.move-tabs [aria-pressed="true"]'));
      await expectUncovered(page.locator('.swap-form .details-row summary'));
      await expectUncovered(page.locator('#swap-next-step'));
    }
    if (n === 15) {
      expect(await page.evaluate(() => window.scrollY), 'Full-page Buy must start above the sticky header').toBe(0);
      await expectUncovered(page.getByRole('heading', { level: 1 }));
      await expectUncovered(page.getByRole('heading', { level: 2, name: COPY['nav.swap'], exact: true }));
    }
    await page.screenshot({ path: join(DIR, `${n}-${route}-${state}-${width}-full.png`), fullPage: true, animations: 'disabled' });
  }
  await page.setViewportSize(keep);
}
/** Reach a control with the keyboard model: focus it, then press a key. */
async function press(page: Page, target: Locator, key = 'Enter'): Promise<void> { await target.focus(); await page.keyboard.press(key); }
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name, exact: true });
const connected = async (page: Page) => { await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); };
const move = (account: string, patch: Record<string, unknown> = {}) => ({ ...bridgeAddressFixture('out', account), ...patch });
const seedMoves = (page: Page, moves: unknown[]) => page.addInitScript(({ key, moves }) => {
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(moves));
}, { key: movesKey(NET.id), moves });
const swapRecord = (account: string, n: number, state = 'failed') => {
  const digit = (n % 9 + 1).toString(); const id = n.toString(16).padStart(8, '0');
  // Only a record that never got a reference can be dismissed (activity.ts dismissible): unconfirmed, note noHash.
  const leg = state === 'unconfirmed' ? { chain: 'polkadex', kind: 'swap', state, note: 'noHash' }
    : { chain: 'polkadex', kind: 'swap', state, txHash: `0x${id}${digit.repeat(56)}`, sentBlock: 10 };
  return {
    v: 1, id, network: NET.id, account, kind: 'swap', state, createdMs: 1_000 + n, updatedMs: 1_000 + n,
    legs: [leg], amounts: { in: '1000000000000', outMin: '1000000' },
    pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'screens', supportCode: `0x${id}`,
  };
};
const seedSwaps = (page: Page, account: string, count: number, state = 'failed') => page.addInitScript(({ key, records }) => {
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(records));
}, { key: activityKey(NET.id), records: Array.from({ length: count }, (_, i) => swapRecord(account, i + 1, state)) });
const toActivity = async (page: Page, wallet: Parameters<typeof connectWallet>[1]) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await press(page, nav(page, COPY['nav.activity'])); await expect(page.getByRole('heading', { level: 1, name: COPY['nav.activity'] })).toBeVisible();
};
// Exact: the status region's label "Activity import status" also contains "Import".
const importInput = (page: Page) => page.getByLabel(COPY['activity.import'], { exact: true });
const importFile = (page: Page, name: string, body: string | Buffer) => importInput(page).setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) });
const importStatus = (page: Page) => page.getByRole('status', { name: COPY['activity.importStatus'] });

test('1 wallet menu: typed "main a" on a list with "Main account"', async ({ page }) => {
  await showWalletTypeahead(page);
  await shoot(page, 1, 'wallet', 'account-typeahead-space');
});

test('2 activity: import of a file over the limit', async ({ page, wallet }) => {
  await toActivity(page, wallet);
  await importFile(page, 'big.json', Buffer.alloc(2_000_001, 120));
  await expect(importStatus(page)).toHaveText(t('activity.import.tooLarge', { size: '2 MB' }));
  await importInput(page).focus();
  await shoot(page, 2, 'activity', 'import-too-large');
});

test('3 activity: import of another network, a wrong version and a text file', async ({ page, wallet }) => {
  await toActivity(page, wallet);
  const cases: [string, string, string][] = [
    ['other-network', JSON.stringify({ v: 2, network: 'another', activity: [], moves: [] }), t('activity.import.wrongNetwork', { network: NET.label })],
    ['wrong-version', JSON.stringify({ v: 9, network: NET.id, activity: [], moves: [] }), COPY['activity.import.wrongVersion']],
    ['text-file', 'this is not an activity export', COPY['activity.import.unreadable']],
  ];
  for (const [state, body, line] of cases) {
    await importFile(page, `${state}.json`, body); await expect(importStatus(page)).toHaveText(line);
    await importInput(page).focus(); await shoot(page, 3, 'activity', state);
  }
});

test('4 activity: Copy details by Enter, then six seconds later', async ({ page, wallet, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seedSwaps(page, wallet.address, 1); await toActivity(page, wallet);
  const copy = page.getByRole('button', { name: COPY['activity.copy'] }).first(); await press(page, copy);
  await expect(page.getByText(COPY['activity.copied'])).toBeVisible(); await shoot(page, 4, 'activity', 'copied');
  await page.waitForTimeout(6_000); await expect(page.getByText(COPY['activity.copied'])).toHaveCount(0);
  await expect(copy).toBeFocused(); await shoot(page, 4, 'activity', 'copied-after-6s');
});

test('5 activity: 120 swaps, first view', async ({ page, wallet }) => {
  await seedSwaps(page, wallet.address, 120); await toActivity(page, wallet);
  await expect(page.locator('ul.activity > li')).toHaveCount(50);
  await expect(page.getByRole('button', { name: t('activity.showMore', { n: '50' }) })).toBeVisible();
  await expect(page.getByRole('status', { name: COPY['activity.results'] })).toHaveText(t('activity.resultCount', { n: '120' }));
  await shoot(page, 5, 'activity', '120-swaps');
});

test('6 activity: after Enter on Show more the ring is on row 51', async ({ page, wallet }) => {
  await seedSwaps(page, wallet.address, 120); await toActivity(page, wallet);
  await press(page, page.getByRole('button', { name: t('activity.showMore', { n: '50' }) }));
  await expect(page.locator('ul.activity > li')).toHaveCount(100);
  await expect(page.locator('ul.activity > li').nth(50)).toBeFocused(); await shoot(page, 6, 'activity', 'show-more-row-51');
});

test('7 activity: 450 records show the near-limit note', async ({ page, wallet }) => {
  await seedSwaps(page, wallet.address, 450); await toActivity(page, wallet);
  await expect(page.getByText(t('activity.nearLimit', { max: '500' }))).toBeVisible(); await shoot(page, 7, 'activity', 'near-limit');
});

test('8 swap: settings open with an invalid custom value', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await press(page, page.getByRole('button', { name: COPY['swap.settings'] }));
  await page.getByRole('radio', { name: COPY['swap.protection.custom'] }).focus(); await page.keyboard.press('Space');
  await page.getByLabel(COPY['swap.protection.customLabel']).fill('99');
  await expect(page.locator('.settings-panel [role="status"] p')).toHaveCount(1);
  await shoot(page, 8, 'swap', 'settings-invalid');
});

test('9 pool: settings open with an invalid custom value', async ({ page, wallet }) => {
  await open(page, '/pool', COPY['nav.pool']); await connected(page); await connectWallet(page, wallet);
  await press(page, page.getByRole('button', { name: COPY['swap.settings'] }));
  await page.getByRole('radio', { name: COPY['swap.protection.custom'] }).focus(); await page.keyboard.press('Space');
  await page.getByLabel(COPY['swap.protection.customLabel']).fill('99');
  await shoot(page, 9, 'pool', 'settings-invalid');
});

test('10 swap: review opened with Enter from the pay field, then Back', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  const pay = page.getByRole('textbox', { name: /^You pay/ }); await pay.focus(); await page.keyboard.type('1');
  // Enter opens the review only while Review swap is enabled (design 5.2); before the quote arrives it does nothing.
  await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeEnabled(); await expect(pay).toBeFocused();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] }); await expect(sheet).toBeVisible();
  await expect(sheet.locator('.sheet-head button.icon-button')).toHaveAttribute('aria-label', COPY['wallet.close']);
  await shoot(page, 10, 'swap', 'review-by-enter');
  await press(page, sheet.getByRole('button', { name: COPY['swap.cancel'] })); await expect(pay).toBeFocused(); await shoot(page, 10, 'swap', 'review-back');
});

test.describe('Move keyboard review', () => {
  test.use({ blockTimeMs: 0 });
  test('11 across: Move review opened with Enter', async ({ page, wallet, node, watch }) => {
    node.seedReviewStorage(storage.entries);
    await mockSepolia(page);
    await open(page, '/', COPY['nav.swap']); await connected(page);
    const banner = page.getByRole('banner');
    await press(page, banner.getByRole('button', { name: COPY['wallet.connectWallet'] }));
    await press(page, page.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await expect(banner.getByRole('button', { name: shortAddress(wallet.address) })).toBeVisible();
    await press(page, page.getByRole('button', { name: COPY['move.across'], exact: true }));
    await press(page, directionButton(page));
    await press(page, page.getByRole('combobox', { name: 'To Sepolia' }), 'End');
    await press(page, page.getByRole('button', { name: 'Send to another address' }));
    const recipient = '0x' + '12'.repeat(20);
    await page.getByLabel(t('move.recipient', { chain: 'Sepolia' })).focus();
    await page.keyboard.type(recipient);
    const amount = page.getByLabel('Amount of tUSDT');
    await press(page, amount, '2');
    await expect(page.getByRole('status', { name: 'You get at least (estimate)' })).toHaveText('2 tUSDT');
    const dialog = page.getByRole('dialog', { name: COPY['move.reviewTitle'] });
    const title = dialog.getByRole('heading', { name: COPY['move.reviewTitle'] });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await press(page, amount);
      await expect(title).toBeFocused();
      await expectUncovered(title);
      await expect(dialog).toContainText(recipient);
      await expect(dialog.getByRole('button', { name: COPY['move.confirm'] })).toBeDisabled();
      await shoot(page, 11, 'across', 'review-by-enter', [width]);
      await press(page, dialog.getByRole('button', { name: COPY['swap.cancel'], exact: true }));
      await expect(dialog).toHaveCount(0);
      await expect(amount).toBeFocused();
      await expect(amount).toHaveValue('2');
      await shoot(page, 11, 'across', 'review-back', [width]);
      await expectUncovered(amount);
    }
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
});

test('12 status: a status file with an unknown message key', async ({ page, statusHost }) => {
  statusHost.scenario = 'unknownMessage';
  await open(page, '/status', COPY['nav.status']);
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.schema']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  await shoot(page, 12, 'status', 'unknown-message');
});
test('13 status: the page left open for a day, a status file has no expiry', async ({ page, statusHost }) => {
  statusHost.scenario = 'valid';
  const time = new Date(statusHost.signedAtS * 1000);
  // Start earlier so pauseAt cannot race the advancing installed clock.
  await page.clock.install({ time: new Date(time.getTime() - 3_600_000) });
  await page.clock.pauseAt(time);
  await open(page, '/status', COPY['nav.status']);
  await expect(page.getByText(COPY['status.newOps.on'], { exact: true })).toBeVisible();
  await nav(page, COPY['nav.help']).focus();
  await shoot(page, 13, 'status', 'open');
  await page.clock.fastForward(86_400_000);
  // No expiry: the file still counts at once. The jump also times out the connection, so the clock must run for it to come back.
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.none']);
  await page.clock.resume();
  await expect(page.getByText(COPY['status.newOps.on'], { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(nav(page, COPY['nav.help'])).toBeFocused();
  await shoot(page, 13, 'status', 'a-day-later');
});
test.describe('staged swap recovery', () => {
  test.use({ chainFixture: withMoves });
  test('14 staged route: the reference field in its four states', async ({ page, chain, node, wallet, watch }) => {
    const [owner, other] = TYPEAHEAD_ACCOUNTS;
    const placed = node.placeForeign(owner!.address);
    const journey = { network: NET.genesisHash,
      checkpoint: { id: 'recovery1', account: owner!.address, from: 'PDEX', to: 'USDT', callHex: placed.callHex, hash: null, firstBlock: placed.block },
      form: { direction: 'out', asset: 'USDT', text: '1', recipient: '' } };
    const key = journeyKey(NET.id);
    await page.addInitScript(({ key, journey }) => localStorage.setItem(key, JSON.stringify(journey)), { key, journey });

    // Hold the lookup until both widths have captured the busy state. Other RPC reads continue.
    let hold = false;
    const resume: (() => void)[] = [];
    chain.attach = send => {
      const socket = node.connect(send);
      return { close: socket.close, message(text) {
        if (hold && JSON.parse(text).method === 'chain_getBlock') resume.push(() => socket.message(text));
        else socket.message(text);
      } };
    };

    await showWalletTypeahead(page);
    await page.keyboard.press('Enter');
    const account = (address: string) => page.getByRole('banner').getByRole('button', { name: shortAddress(address) });
    await expect(account(other!.address)).toBeVisible();
    await press(page, page.getByRole('button', { name: COPY['move.across'] }));
    const field = page.getByRole('textbox', { name: COPY['move.recoverHash'] });
    const back = page.getByRole('button', { name: COPY['move.back'], exact: true });
    await expect(field).toBeDisabled();
    await expect(page.getByText(t('move.recovery.otherAccount', { address: shortAddress(owner!.address) }))).toBeVisible();
    await back.focus();
    await shoot(page, 14, 'staged', 'other-account');

    await press(page, account(other!.address));
    await press(page, page.getByRole('option', { name: /^Alice/ }));
    await expect(account(owner!.address)).toBeVisible();
    await expect(field).toBeEnabled();
    await field.focus();
    await page.keyboard.type('0x123');
    await page.keyboard.press('Enter');
    await expect(field).toHaveAccessibleDescription(COPY['move.invalidReference']);
    await shoot(page, 14, 'staged', 'invalid');

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('0x' + 'ab'.repeat(32));
    hold = true;
    await page.keyboard.press('Enter');
    await expect.poll(() => resume.length).toBeGreaterThan(0);
    await expect(field).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: COPY['move.check.action'] })).toBeDisabled();
    await shoot(page, 14, 'staged', 'checking');
    hold = false;
    for (const send of resume) send();
    await expect(field).toHaveAccessibleDescription(COPY['move.referenceNotFound']);
    await expect(field).toBeEditable();
    await shoot(page, 14, 'staged', 'not-found');
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).checkpoint.hash, key)).toBeNull();
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });

  test('15 staged buy route with the swap card: heading outline', async ({ page, node, wallet, watch }) => {
    // Simulate an arrival at the start of this route. Older receipts belong to Other Networks.
    const now = Date.now();
    await page.clock.setFixedTime(now);
    const record = { ...bridgeAddressFixture('in', wallet.address, now), state: 'delivered' };
    await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await open(page, '/', COPY['nav.swap']); await connected(page);
    const banner = page.getByRole('banner');
    await press(page, banner.getByRole('button', { name: COPY['wallet.connectWallet'] }));
    await press(page, page.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await expect(banner.getByRole('button', { name: shortAddress(wallet.address) })).toBeVisible();
    await press(page, page.getByText(COPY['route.group'], { exact: true }));
    await press(page, page.locator('.guided-routes').getByRole('radio', { name: 'Buy PDEX', exact: true }), 'Space');
    const legs = page.getByRole('list', { name: COPY['route.tracker'] }).getByRole('listitem');
    await expect(legs.first()).toContainText(COPY['route.state.done']);
    await expect(legs.last()).toHaveAttribute('aria-current', 'step');
    const next = page.getByRole('button', { name: COPY['move.continueSwap'] });
    await expect(next).toBeEnabled();
    await press(page, next);
    await expect(page.getByRole('heading', { level: 2, name: COPY['nav.swap'], exact: true })).toBeFocused();
    await expect(page.locator('#swap-pay')).toBeVisible();
    await expect(page.getByRole('button', { name: COPY['swap.review'], exact: true })).toBeEnabled();
    await shoot(page, 15, 'staged', 'buy-headings');
    expect(wallet.signed).toHaveLength(0);
    expect(node.calls.filter(method => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
});

test('16 swap: empty form has one disabled Swap button and a secondary wallet action', async ({ page }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page);
  await expect(page.locator('main .btn-cta')).toHaveCount(1); await expect(page.locator('.btn-accent')).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] })).toHaveClass(/btn-ghost/);
  await expect(page.locator('main .btn-cta')).toHaveText(COPY['nav.swap']);
  await expect(page.locator('main .btn-cta')).toBeDisabled();
  await shoot(page, 16, 'swap', 'empty-disconnected');
});

test('17 swap and pool: chunk failed, Try again and Reload page look like buttons', async ({ page }) => {
  await failWalletChunk(page); await open(page, '/', COPY['nav.swap']);
  await expect(page.getByRole('alert')).toHaveText(COPY['conn.appPartLoadFailed']);
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible(); await shoot(page, 17, 'swap', 'chunk-failed');
  await open(page, '/pool', COPY['nav.pool']);
  await expect(page.getByRole('alert')).toHaveText(COPY['conn.appPartLoadFailed']); await shoot(page, 17, 'pool', 'chunk-failed');
});

test('18 activity: Dismiss by Enter puts the ring on Keep record', async ({ page, wallet }) => {
  await seedSwaps(page, wallet.address, 2, 'unconfirmed'); await toActivity(page, wallet);
  await press(page, page.getByRole('button', { name: COPY['activity.dismiss'] }).first());
  await expect(page.getByRole('button', { name: COPY['activity.dismissNo'] })).toBeFocused(); await shoot(page, 18, 'activity', 'dismiss-keep');
});

test('19 activity: after Remove record by Enter the ring is on the next row', async ({ page, wallet }) => {
  await seedSwaps(page, wallet.address, 3, 'unconfirmed'); await toActivity(page, wallet);
  await press(page, page.getByRole('button', { name: COPY['activity.dismiss'] }).first());
  await press(page, page.getByRole('button', { name: COPY['activity.dismissYes'] }));
  // The removed row was the first, so the row after it is now the first (UI-11 item 2b).
  await expect(page.locator('ul.activity > li')).toHaveCount(2); await expect(page.locator('ul.activity > li').first()).toBeFocused(); await shoot(page, 19, 'activity', 'remove-next-row');
});

test('20 activity: a row checked by hand and now completed stays in the pending filter', async ({ page, wallet, chain }) => {
  await showKeptActivity(page, wallet, chain);
  await shoot(page, 20, 'activity', 'completed-kept-in-pending');
});
for (const scenario of KEYBOARD_TRANSACTIONS) {
  test(`21 ${scenario.kind}: ring on the tracker heading after Confirm by Enter`, async ({ page, wallet, node }) => {
    await open(page, scenario.route, scenario.pageTitle);
    await connected(page);
    await connectWallet(page, wallet);
    await confirmByKeyboard(page, scenario.kind);
    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const heading = page.getByRole('heading', { name: scenario.title, exact: true });
    await expect(heading).toBeFocused();
    expect(await heading.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    expect(wallet.signed).toHaveLength(1);
    expect(node.included).toHaveLength(1);
    expect(node.included[0]).toMatchObject({ call: scenario.call, ok: true, who: wallet.publicKey });
    await shoot(page, 21, scenario.kind, 'keyboard-tracker');
  });
}

test('22 every page: arrival from the nav by Enter puts the ring on the h1 below the top bar', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  for (const name of [COPY['nav.activity'], COPY['nav.status'], COPY['nav.help'], COPY['nav.pool'], COPY['nav.swap']]) {
    await press(page, nav(page, name)); await expect(page.getByRole('heading', { level: 1, name })).toBeFocused();
    await shoot(page, 22, 'nav', name.toLowerCase().replace(/\W+/g, '-'));
  }
});

for (const poolShares of [false, true]) {
  test.describe(poolShares ? 'wallet with pool shares' : 'wallet without pool shares', () => {
    test.use({ poolShares });
    test(`${poolShares ? 24 : 23} swap: keep-minimum off`, async ({ page, wallet, node }) => {
      await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
      await showWalletMinimum(page, poolShares);
      expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
      await shoot(page, poolShares ? 24 : 23, 'swap', poolShares ? 'cannot-empty' : 'dust-removal');
      if (!poolShares) {
        await page.setViewportSize({ width: 320, height: 800 });
        const warning = page.getByRole('dialog').locator('.note-warn');
        await warning.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expectUncovered(warning);
        await page.screenshot({ path: join(DIR, '23-swap-dust-removal-warning-320.png'), animations: 'disabled' });
      }
    });
  });
}

test.describe('other networks', () => {
  test.use({ chainFixture: withMoves });
  test('25 activity: two moves of the same token and direction, one changes state', async ({ page, wallet }) => {
    await seedMoves(page, [move(wallet.address, { id: 'one', created: 2000 }), move(wallet.address, { id: 'two', created: 1000, hash: `0x${'cd'.repeat(32)}` })]);
    await toActivity(page, wallet);
    await expect(page.locator('.move-progress')).toHaveCount(2);
    await expect(page.locator('.move-progress .sr-only').first()).toContainText(/started/);
    await shoot(page, 25, 'activity', 'two-moves-start-time');
  });
});
