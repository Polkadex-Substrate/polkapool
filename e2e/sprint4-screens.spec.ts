// Fidelity screens for the Sprint 4 UX review (cto-team/plans/2026-11-17-polkapool-sprint4-ux.md, section 13).
// Not a regression test: it saves full-page PNGs for the designer when explicitly enabled. Run it on a machine with
// Chromium:  SPRINT4_SCREENS=1 SCREENS_DIR=<dir> npx playwright test e2e/sprint4-screens.spec.ts
// Each screen is saved at 1280 px (<n>-<route>-<state>.png) and 390 px (<n>-<route>-<state>-phone.png), dark theme.
// Screen 10 simulates a changing transfer. Verify spoken output separately. Screen 29 needs a custom window.
import { failWalletChunk, walletChunk } from './support/walletChunk.ts';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { call, word } from '../src/bridge/abi.ts';
import { COPY, t } from '../src/copy/en.ts';
import storage from '../test/fixtures/storage-394.json' with { type: 'json' };
import { activityKey } from '../src/core/activity/activity.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { limitVars } from '../src/features/swap/format.ts';
import { bridgeAddressFixture } from './support/bridgeAddressFixture.ts';
import { test as disconnected } from './support/disconnected.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { mockSepolia } from './support/mockSepolia.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

const ENABLED = process.env.SPRINT4_SCREENS === '1';
const DIR = process.env.SCREENS_DIR ?? '';
test.skip(!ENABLED, 'Sprint 4 screens are saved only on request: SPRINT4_SCREENS=1 SCREENS_DIR=<dir>');
// A runtime with the move declarations, so Other Networks opens (synthetic, as in the picker spec).
const withMoves = recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url))));

test.beforeAll(() => {
  if (!DIR) throw new Error('SCREENS_DIR is not set: say where the PNGs go');
  mkdirSync(DIR, { recursive: true });
});

/** Saves the page as it stands, at desktop and at phone width. */
async function shoot(page: Page, n: number, route: string, state: string, verify?: () => Promise<void>): Promise<void> {
  for (const [width, suffix] of [[1280, ''], [390, '-phone']] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    expect(await page.evaluate(() => window.scrollY), 'Start full-page captures above the sticky header').toBe(0);
    if (state === 'after-confirm') expect(await page.getByText(COPY['tx.done'], { exact: true }).isVisible()).toBe(true);
    await verify?.();
    await page.screenshot({ path: join(DIR, `${n}-${route}-${state}${suffix}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name, exact: true });

const holdWalletChunk = async (page: Page) => { await page.route(await walletChunk(page), () => new Promise<void>(() => {})); };

const move = (account: string, patch: Record<string, unknown> = {}) => ({ ...bridgeAddressFixture('out', account), ...patch });
const seedMoves = (page: Page, moves: unknown[]) => page.addInitScript(({ key, moves }) => {
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(moves));
}, { key: movesKey(NET.id), moves });
const unsent = (account: string, digit: string, createdMs: number) => ({
  v: 1, id: digit.repeat(8), network: NET.id, account, kind: 'swap', state: 'unconfirmed', createdMs, updatedMs: createdMs,
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'unconfirmed', note: 'noHash' }], amounts: { in: '1000000000000', outMin: '1000000' },
  pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'screens', supportCode: `0x${digit.repeat(8)}`,
});
const seedActivity = (page: Page, records: unknown[]) => page.addInitScript(({ key, records }) => {
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(records));
}, { key: activityKey(NET.id), records });
const connected = async (page: Page) => { await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); };

test('1 swap: wallet-crypto chunk failed', async ({ page }) => {
  await failWalletChunk(page); await open(page, '/', COPY['nav.swap']);
  await expect(page.getByRole('alert')).toHaveText(COPY['conn.appPartLoadFailed']);
  await shoot(page, 1, 'swap', 'chunk-failed');
});

test('2 swap: connected, controller not ready', async ({ page }) => {
  await holdWalletChunk(page); await open(page, '/', COPY['nav.swap']); await connected(page);
  await expect(page.getByText(COPY['conn.preparing'])).toBeVisible();
  await shoot(page, 2, 'swap', 'preparing');
});

test('3 swap: wallet menu open, chunk failed', async ({ page }) => {
  await failWalletChunk(page); await open(page, '/', COPY['nav.swap']);
  await page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] }).click();
  await expect(page.getByText(COPY['wallet.loadFailed'])).toBeVisible();
  await shoot(page, 3, 'swap', 'wallet-menu-chunk-failed');
});

test('4 pool: wallet-crypto chunk failed', async ({ page }) => {
  await failWalletChunk(page); await open(page, '/pool', COPY['nav.pool']);
  await expect(page.getByRole('alert')).toHaveText(COPY['conn.appPartLoadFailed']);
  await shoot(page, 4, 'pool', 'chunk-failed');
});

test('5 activity: chunk failed, one saved move', async ({ page, wallet }) => {
  await seedMoves(page, [move(wallet.address)]); await failWalletChunk(page);
  await open(page, '/activity', COPY['nav.activity']);
  await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
  await expect(page.getByText(COPY['wallet.loadFailed'])).toBeVisible(); await expect(page.getByText(COPY['activity.emptyTitle'])).toHaveCount(0);
  await shoot(page, 5, 'activity', 'chunk-failed-one-move');
});

test.describe('other networks', () => {
  test.use({ chainFixture: withMoves, blockTimeMs: 0 });

  test('6 across: error after an earlier error shows one alert, the later message', async ({ page, wallet, node, watch }) => {
    node.seedReviewStorage(storage.entries);
    await open(page, '/', COPY['nav.swap']); await connected(page);
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    await page.getByRole('combobox', { name: COPY['move.direction'], exact: true }).selectOption('out');
    await page.getByRole('textbox', { name: /^Amount/ }).fill('1');
    const alert = page.locator('.move-card form').getByRole('alert');
    const first = page.getByRole('button', { name: COPY['move.connectEthereum'], exact: true });
    await expect(first).toBeVisible();
    await first.click();
    await expect(alert).toHaveCount(1);
    await expect(alert).toBeVisible();
    await expect(alert).toHaveText(COPY['move.noEvmWallet']);
    await connectWallet(page, wallet);
    await page.getByRole('button', { name: 'Send to another address' }).click();
    await page.getByRole('textbox', { name: t('move.recipient', { chain: NET.bridge!.chainName }), exact: true }).fill('not an address');
    await page.getByRole('button', { name: COPY['move.review'] }).click();
    await expect(alert).toHaveCount(1);
    await expect(alert).toBeVisible();
    await expect(alert).toHaveText(COPY['move.evmAddress']);
    await shoot(page, 6, 'across', 'second-error');
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });

  test('9 across: the form, both directions in the select', async ({ page }) => {
    await open(page, '/', COPY['nav.swap']); await connected(page);
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    const select = page.getByRole('combobox', { name: COPY['move.direction'], exact: true });
    await expect(select.locator('option')).toHaveText([t('move.in', { chain: NET.bridge!.chainName, network: NET.label }), t('move.out', { chain: NET.bridge!.chainName, network: NET.label })]);
    await select.selectOption('out');
    await page.getByRole('button', { name: 'Send to another address' }).click();
    await expect(page.getByRole('textbox', { name: t('move.recipient', { chain: NET.bridge!.chainName }), exact: true })).toBeVisible();
    await shoot(page, 9, 'across', 'form-both-directions');
  });

  for (const [screen, title] of [[7, 'review sheet open with an error'], [8, 'route check failed with an unknown error']] as const) {
    test(`${screen} across: ${title}`, async ({ page, wallet, node, chain, watch }) => {
      // Stop even a mistaken confirmation before the test wallet can sign.
      let requests = 0;
      wallet.signPayload = () => { requests++; throw new Error('Unexpected signing request'); };
      node.seedReviewStorage(storage.entries);
      await mockSepolia(page);
      const attach = chain.attach!;
      let failRead = false, failures = 0;
      chain.attach = send => {
        const socket = attach(send);
        return { close: socket.close, message(text) {
          const { method, id } = JSON.parse(text);
          if (failRead && method === 'chain_getFinalizedHead') {
            failures++;
            send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'route read interrupted' } }));
          } else socket.message(text);
        } };
      };
      await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
      await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
      await page.getByLabel(COPY['move.direction'], { exact: true }).selectOption('out');
      await page.getByRole('combobox', { name: 'To Sepolia' }).selectOption('USDT');
      await page.getByLabel('Amount of tUSDT').fill('2');
      await page.getByRole('button', { name: 'Send to another address' }).click();
      await page.getByLabel(t('move.recipient', { chain: 'Sepolia' })).fill('0x' + '12'.repeat(20));
      await expect(page.getByRole('status', { name: 'You get at least (estimate)' })).toHaveText('2 tUSDT');
      failRead = screen === 8;
      await page.getByRole('button', { name: COPY['move.review'], exact: true }).click();
      const dialog = page.getByRole('dialog', { name: COPY['move.reviewTitle'] });
      if (screen === 7) {
        const fee = dialog.getByText(COPY['move.tokenFee'], { exact: true }).locator('..').locator('dd');
        await expect(fee).toHaveText('1 tUSDT');
        // Change the simulated bridge fee between review and revalidation (2 tUSDT in base units).
        node.tick();
        node.seedReviewStorage(storage.entries.map(e =>
          e.item === 'IsmpParams.BridgeFees' && e.args[0] === NET.assets.USDT!.assetsPalletId
            ? { ...e, value: '0x80841e00000000000000000000000000' } : e));
        await dialog.getByRole('checkbox').check();
        const confirm = dialog.getByRole('button', { name: COPY['move.confirm'], exact: true });
        await confirm.click();
        await expect(fee).toHaveText('2 tUSDT');
        await expect(dialog.getByRole('checkbox')).not.toBeChecked();
        await expect(confirm).toBeDisabled();
      }
      const alert = (screen === 7 ? dialog : page.locator('.move-card form')).getByRole('alert');
      await expect(alert).toHaveText(COPY[screen === 7 ? 'move.changed' : 'move.routeUnchecked']);
      if (screen === 8) {
        expect(failures).toBeGreaterThan(0);
        await expect(dialog).toHaveCount(0);
      }
      await shoot(page, screen, 'across', screen === 7 ? 'fee-changed' : 'route-unchecked', async () => {
        await expect(page.getByRole('alert')).toHaveCount(1);
        await alert.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(alert);
        if (screen === 8) await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      });
      expect(requests).toBe(0);
      expect(node.calls.filter(method => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  }
  test('10 across: latest move card, state changing', async ({ page, wallet, node, watch }) => {
    const record = move(wallet.address, { state: 'delivery', timeoutSeconds: 0, commitment: '0x' + 'cd'.repeat(32) });
    await seedMoves(page, [record]);
    const bridge = NET.bridge!;
    let arrived = false;
    const reads: boolean[] = [];
    await page.route(new URL(bridge.rpcUrl).href, async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const { method, id, params } = route.request().postDataJSON();
      if (method === 'eth_chainId') return route.fulfill({ headers, json: { jsonrpc: '2.0', id, result: '0x' + bridge.chainId.toString(16) } });
      expect(method).toBe('eth_call');
      expect(params).toEqual([{ to: bridge.host, data: call('requestReceipts(bytes32)', 'cd'.repeat(32)) }, 'finalized']);
      reads.push(arrived);
      await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result: '0x' + word(arrived ? 1n : 0n) } });
    });

    await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
    await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
    const card = page.locator('.move-progress').filter({ has: page.getByRole('heading', { name: COPY['move.progressTitle'] }) });
    const status = card.locator('.move-state');
    await expect.poll(() => reads.includes(false)).toBe(true);
    await expect(status).toHaveText(COPY['move.state.delivery']);
    const region = await status.elementHandle();
    for (const state of ['sent', 'received'] as const) {
      const message = COPY[state === 'sent' ? 'move.state.delivery' : 'move.state.delivered'];
      // Let the normal poll discover the receipt without a click, reload or replacement live region.
      if (state === 'received') arrived = true;
      await expect(status).toHaveText(message, { timeout: 30_000 });
      await shoot(page, 10, 'across', state, async () => {
        await expect(status).toHaveRole('status');
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect(status).toHaveAttribute('aria-atomic', 'true');
        expect(await region.evaluate((el, text) => el.isConnected && el.textContent === text, message)).toBe(true);
        await status.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(status);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      });
    }
    expect(reads.at(-1)).toBe(true);
    expect(wallet.signed).toHaveLength(0);
    expect(node.calls.filter(method => method === 'author_submitExtrinsic' || method === 'author_submitAndWatchExtrinsic')).toEqual([]);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
  test('29 across: review sheet with a 3600 second window', async () => { test.fixme(true, 'needs a live move route and a build whose config sets a 3600 second window (test build)'); });
});

test('11 activity: two move rows', async ({ page, wallet }) => {
  await seedMoves(page, [move(wallet.address, { id: 'one', created: 2000 }), move(wallet.address, { id: 'two', created: 1000, hash: `0x${'cd'.repeat(32)}` })]);
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await nav(page, COPY['nav.activity']).click();
  await expect(page.locator('.move-progress')).toHaveCount(2);
  await shoot(page, 11, 'activity', 'two-moves');
});

test('12 to 14 activity: Dismiss asked, Remove record, and a hand check in a filtered list', async ({ page, wallet }) => {
  await seedActivity(page, [unsent(wallet.address, 'a', 3000), unsent(wallet.address, 'b', 2000), unsent(wallet.address, 'c', 1000)]);
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await nav(page, COPY['nav.activity']).click();
  const rows = page.locator('ul.activity > li');
  await expect(rows).toHaveCount(3);
  await rows.nth(1).getByRole('button', { name: COPY['activity.dismiss'] }).click();
  await expect(rows.nth(1).getByRole('button', { name: COPY['activity.dismissNo'] })).toBeFocused();
  await shoot(page, 12, 'activity', 'dismiss-pressed');
  await rows.nth(1).getByRole('button', { name: COPY['activity.dismissYes'] }).click();
  await expect(rows).toHaveCount(2); await expect(rows.nth(1)).toBeFocused();
  await shoot(page, 13, 'activity', 'after-remove');
  await page.getByRole('combobox', { name: COPY['activity.status'] }).selectOption('pending');
  await shoot(page, 14, 'activity', 'pending-filter');
});

test('15 swap: just after Confirm', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
  await page.getByRole('button', { name: COPY['swap.review'] }).click();
  await page.getByRole('dialog', { name: COPY['swap.reviewTitle'] }).getByRole('button', { name: COPY['swap.confirm'] }).click();
  await expect(page.locator('.tracker-title')).toBeFocused();
  await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
  await shoot(page, 15, 'swap', 'after-confirm');
});

test('16 pool: just after Confirm', async ({ page, wallet }) => {
  await open(page, '/pool', COPY['nav.pool']); await connected(page); await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
  await page.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }).click();
  await page.getByRole('dialog', { name: COPY['pool.review.addTitle'] }).getByRole('button', { name: COPY['pool.confirmAdd'] }).click();
  await expect(page.locator('.tracker-title')).toBeFocused();
  await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
  await shoot(page, 16, 'pool', 'after-confirm');
});

test('17 every route arrived from the nav: title and heading focus', async ({ page }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page);
  let n = 0;
  for (const [name, route] of [[COPY['nav.pool'], 'pool'], [COPY['nav.activity'], 'activity'], [COPY['nav.status'], 'status'], [COPY['nav.help'], 'help'], [COPY['nav.swap'], 'swap']] as const) {
    await nav(page, name).click();
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeFocused();
    await expect(page).toHaveTitle(t('page.title', { page: name, app: t('app.titleTestnet', { app: COPY['app.name'] }) }));
    await shoot(page, 17, route, `arrived-from-nav-${++n}`);
  }
});

test('18 activity: deferred page loading', async ({ page }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page);
  await page.route(/\/assets\/ActivityPage-[^/]+\.js$/, () => new Promise<void>(() => {}));
  await nav(page, COPY['nav.activity']).click();
  await expect(page.getByText(t('page.loading', { page: COPY['nav.activity'] }))).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: COPY['nav.activity'] })).toBeFocused();
  await shoot(page, 18, 'activity', 'loading');
});

test('19 not found', async ({ page }) => {
  await page.goto('/#/nope');
  await expect(page.getByRole('heading', { level: 1, name: COPY['shell.notFound'] })).toBeVisible();
  await expect(page).toHaveTitle(t('page.title', { page: COPY['page.notFoundTitle'], app: t('app.titleTestnet', { app: COPY['app.name'] }) }));
  await shoot(page, 19, 'nope', 'not-found');
});

test.describe('help states', () => {
  test.describe('moves out open', () => {
    test.use({ chainFixture: withMoves });
    test('20 help: moves out open', async ({ page }) => {
      await open(page, '/help', COPY['nav.help']); await connected(page);
      await expect(page.getByText(t('help.moveOut.open', { chain: NET.bridge!.chainName })).first()).toBeAttached();
      await page.locator('details.faq-item').evaluateAll((all) => all.forEach((d) => d.setAttribute('open', '')));
      await shoot(page, 20, 'help', 'moves-out-open');
    });
    test('21 help: moves out paused by the status file', async ({ page, statusHost }) => {
      statusHost.scenario = 'halt';
      await open(page, '/help', COPY['nav.help']); await connected(page);
      await expect(page.getByText(t('help.moveOut.paused', { chain: NET.bridge!.chainName })).first()).toBeAttached();
      await page.locator('details.faq-item').evaluateAll((all) => all.forEach((d) => d.setAttribute('open', '')));
      await shoot(page, 21, 'help', 'moves-out-paused');
    });
  });
  test.describe('legacy runtime 393', () => {
    test.use({ chainFixture: loadFixture(fileURLToPath(new URL('../', import.meta.url)), 393) });
    test('22 help: runtime not capable', async ({ page }) => {
      await open(page, '/help', COPY['nav.help']); await connected(page);
      await page.locator('details.faq-item').evaluateAll((all) => all.forEach((d) => d.setAttribute('open', '')));
      await expect(page.getByText(t('help.moveOut.upgrade', { chain: NET.bridge!.chainName }), { exact: true }).first()).toBeVisible();
      await shoot(page, 22, 'help', 'runtime-not-capable');
    });
  });
});

test('23 status: a status file with an unknown message key', async ({ page, statusHost }) => {
  statusHost.scenario = 'unknownMessage';
  await open(page, '/status', COPY['nav.status']);
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.schema']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  await shoot(page, 23, 'status', 'unknown-message');
});

test('24 swap: paused by the status file', async ({ page, statusHost }) => {
  statusHost.scenario = 'halt';
  await open(page, '/', COPY['nav.swap']); await connected(page);
  await expect(page.getByText(COPY['status.paused.second']).first()).toBeVisible();
  await shoot(page, 24, 'swap', 'paused');
  await page.setViewportSize({ width: 390, height: 800 });
  const notice = page.locator('#swap-issue');
  await notice.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expectUncovered(notice);
  await page.screenshot({ path: join(DIR, '24-swap-paused-notice-phone.png') });
});

disconnected('25 swap: no wallet found', async ({ page }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page);
  await page.getByRole('banner').getByRole('button', { name: COPY['wallet.connectWallet'] }).click();
  await expect(page.locator('.swap-form .btn-cta')).toBeDisabled();
  const menu = page.getByRole('group', { name: COPY['wallet.none'] });
  await expect(menu.getByText(COPY['wallet.none'], { exact: true })).toBeVisible();
  await expect(menu.getByText(COPY['wallet.get'], { exact: true })).toBeVisible();
  await shoot(page, 25, 'swap', 'no-wallet');
});

test('26 to 28 swap and pool settings: invalid protection, fee row, keep-minimum toggle', async ({ page, wallet }) => {
  await open(page, '/', COPY['nav.swap']); await connected(page); await connectWallet(page, wallet);
  await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
  await page.getByRole('button', { name: COPY['swap.settings'] }).click();
  await page.getByRole('radio', { name: COPY['swap.protection.custom'] }).check();
  await page.getByRole('textbox', { name: COPY['swap.protection.customLabel'], exact: true }).fill('9');
  await expect(page.getByText(t('protection.invalid', { protectionMax: '5%' })).first()).toBeVisible();
  await shoot(page, 26, 'swap', 'protection-invalid');
  await page.getByRole('textbox', { name: COPY['swap.protection.customLabel'], exact: true }).fill('1');
  const limits = limitVars(NET);
  const toggle = page.getByRole('checkbox', { name: t('swap.keepMinToggle', limits), exact: true });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText(t('swap.keepMinOff', limits), { exact: true })).toBeVisible();
  await shoot(page, 28, 'swap', 'keep-minimum-off');
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('alert').filter({ hasText: t('swap.keepMinWarn', limits) })).toBeVisible();
  await shoot(page, 28, 'swap', 'keep-minimum-on');
  await nav(page, COPY['nav.pool']).click();
  // Open both disclosures before Settings. Clicking outside Settings closes it.
  await page.getByText(COPY['pool.overview'], { exact: true }).click();
  await page.getByText(COPY['pool.more'], { exact: true }).click();
  await page.getByRole('button', { name: COPY['swap.settings'] }).click();
  await shoot(page, 27, 'pool', 'settings-and-fee', async () => {
    await expect(page.getByText(t('pool.settingsHelp', limits), { exact: true })).toBeVisible();
    await expect(page.getByText(COPY['pool.feeLabel'], { exact: true })).toBeVisible();
    await expect(page.getByText(t('pool.feeValue', limits), { exact: true })).toBeVisible();
  });
});
