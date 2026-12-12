// The swap and pool flows click by click (M10), on a production build in a
// real browser, against the stateful fake chain (e2e/support/fakeNode.ts) and
// an injected wallet whose key stays in the test process. Every expectation
// is computed outside the app: amounts from the chain's ledger and the
// reference pool maths (e2e/support/amm.ts), results from the events the
// chain emitted, so a broken quote, call, signature, event reading or balance
// refresh fails a test. The manual flows these automate are TESTING-M2.md
// (swap) and TESTING-M3.md (pool).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { loadFixture } from './support/fakeChain.ts';
import { COPY, t } from '../src/copy/en.ts';
import { TESTNET } from '../src/config/networks.ts';
import { sharesOf } from '../src/features/pool/view.ts';
import * as ref from './support/amm.ts';
import { atLeast, atMost } from './support/protection.ts';
import { ED, FEE, PDEX_UNIT, type Included } from './support/fakeNode.ts';
import { connection, open } from './support/fixtures.ts';
import { balanceLine, connectWallet, expect, pdex, test, usdt } from './support/flowFixtures.ts';
import { fieldText as field6, units } from './support/text.ts';

/** The default price protection the build ships with, read from config; the expected limits come from e2e/support/protection.ts, not the app (review M1). */
const BPS = TESTNET.limits.protectionDefaultBps;
const must = <T>(r: ref.Res<T>): T => { if (!r.ok) throw new Error(`reference maths refused: ${r.e}`); return r.v; };
const nav = (page: Page) => page.getByRole('navigation', { name: COPY['nav.main'] });
const eventData = (inc: Included, method: string) => {
  const e = inc.events.find((x) => x.method === method);
  if (!e) throw new Error(`no ${method} in ${inc.call}`);
  return e.data;
};

async function startConnected(page: Page, wallet: Parameters<typeof connectWallet>[1], hash = '/', heading: string = COPY['nav.swap']): Promise<void> {
  await open(page, hash, heading);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
}

const payBox = (page: Page, symbol: string) => page.getByRole('textbox', { name: `${COPY['swap.pay']} ${symbol}` });
const receiveBox = (page: Page, symbol: string) => page.getByRole('textbox', { name: `${COPY['swap.receive']} ${symbol}` });

test.describe('wallet', () => {
  test('header balances at 320 px and double text size fit and dismiss by keyboard', async ({ page, wallet, node, watch }) => {
    await page.route('**/*.css', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/font-size:\s*([\d.]+)px/g, (_, px: string) => `font-size: ${Number(px) * 2}px`);
      await route.fulfill({ response, body });
    });
    await page.setViewportSize({ width: 320, height: 600 });
    await startConnected(page, wallet);
    // Open from the end of the page. Bringing the trigger into view should not clip the popup.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const trigger = page.locator('.chip-button');
    await trigger.click();
    const panel = page.getByRole('region', { name: 'Balances' });
    await expect(panel).toContainText('Worth now');
    await expect(panel).toContainText('tUSDT');
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= 320)).toBe(true);
    const picker = page.locator('.wallet-panel');
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(trigger).toBeInViewport({ ratio: 1 });
    expect((await picker.boundingBox())!.y).toBeGreaterThanOrEqual(await trigger.evaluate(el => el.getBoundingClientRect().bottom));
    await picker.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(picker.getByRole('button', { name: COPY['wallet.disconnect'], exact: true })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(panel).toHaveCount(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });

  test('connect: the injected wallet shares its account, the header shows it, both balances come from the chain', async ({ page, wallet, node, watch }) => {
    await startConnected(page, wallet);
    const a = node.account(wallet.publicKey);
    await expect(balanceLine(page, pdex(a.free))).toBeVisible();
    await expect(balanceLine(page, usdt(a.usdt))).toBeVisible();
    const empty = page.getByRole('button', { name: COPY['nav.swap'], exact: true });
    await expect(empty).toBeDisabled();
    await expect(empty).toHaveAccessibleDescription(COPY['swap.cta.enterAmount']);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });
});

test.describe('swap', () => {
  test('exact in, PDEX to tUSDT: quote, review, sign, success from the events, balances update, Activity lists it', async ({ page, wallet, node, watch }) => {
    await startConnected(page, wallet);
    const before = node.account(wallet.publicKey);
    const [rP, rU] = node.reserves()!;
    const amountIn = 10n * PDEX_UNIT;
    const out = must(ref.amountOut(amountIn, rP, rU));
    await payBox(page, 'PDEX').fill('10');
    await expect(receiveBox(page, 'tUSDT')).toHaveValue(field6(out, 6, 'down'));
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    await expect(review.getByText(usdt(atLeast(out, BPS)), { exact: true })).toBeVisible();
    await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const inc = node.included.at(-1)!;
    expect(inc).toMatchObject({
      call: 'assetConversion.swapExactTokensForTokens', ok: true, who: wallet.publicKey,
      args: { path: ['PDEX', 'USDT'], amountIn, amountOutMin: atLeast(out, BPS), sendTo: wallet.publicKey, keepAlive: true },
    });
    expect(wallet.signed).toHaveLength(1);
    const executed = eventData(inc, 'SwapExecuted');
    expect(executed.amountOut).toBe(out);
    await expect(page.getByText(t('swap.result.received', { amount: usdt(out) }), { exact: true })).toBeVisible();
    await expect(page.getByText(t('swap.result.paid', { amount: pdex(amountIn, 'up') }), { exact: true })).toBeVisible();

    await page.getByRole('button', { name: COPY['swap.again'] }).click();
    const after = node.account(wallet.publicKey);
    expect(after).toMatchObject({ free: before.free - amountIn - FEE, usdt: before.usdt + out });
    await expect(balanceLine(page, pdex(after.free))).toBeVisible();
    await expect(balanceLine(page, usdt(after.usdt))).toBeVisible();

    await nav(page).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const item = page.getByRole('listitem').filter({ hasText: t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }) });
    await expect(item).toHaveCount(1);
    await expect(item.getByText(t('activity.actual', { paid: pdex(amountIn, 'up'), received: usdt(out) }), { exact: true })).toBeVisible();
    await expect(item.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    // Activity starts the lazy Move chunk and controller (swap-first-load guard); wait for them to
    // settle so an error they raise, or a chain call the fake does not know, fails this test.
    await page.waitForLoadState('networkidle');
    // The chunk landed: the Activity page is up (the empty move list renders no region, UI-24) and neither the loading nor the failure line is (review H1).
    await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
    await expect(page.getByText(COPY['activity.movesLoading'])).toHaveCount(0);
    await expect(page.getByText(COPY['activity.movesLoadFailed'])).toHaveCount(0);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });

  test.describe('legacy runtime 393', () => {
    test.use({ chainFixture: loadFixture(fileURLToPath(new URL('../', import.meta.url)), 393) });
    test('Across stays closed with the upgrade note when fee settings are absent', async ({ page, wallet, node, watch }) => {
      await startConnected(page, wallet);
      const tabs = page.getByRole('group', { name: COPY['move.mode'] });
      await expect(tabs.getByRole('button', { name: COPY['move.across'] })).toBeDisabled();
      await expect(tabs.getByText(COPY['move.upgradeNote'])).toBeVisible();
      await expect(tabs.getByRole('button', { name: COPY['move.local'] })).toHaveAttribute('aria-pressed', 'true');
      await page.waitForLoadState('networkidle');
      await expect(payBox(page, 'PDEX')).toBeVisible();
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(node.unknownCalls).toEqual([]);
    });
  });

  test('runtime 394 enables Across without changing the selected local swap', async ({ page, wallet, node, watch, chainFixture }) => {
    expect(chainFixture.specVersion).toBe(394);
    await startConnected(page, wallet);
    const tabs = page.getByRole('group', { name: COPY['move.mode'] });
    await expect(tabs.getByRole('button', { name: COPY['move.across'] })).toBeEnabled();
    await expect(tabs.getByText(COPY['move.upgradeNote'])).toHaveCount(0);
    await expect(tabs.getByRole('button', { name: COPY['move.local'] })).toHaveAttribute('aria-pressed', 'true');
    await page.waitForLoadState('networkidle');
    await expect(payBox(page, 'PDEX')).toBeVisible();
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(node.unknownCalls).toEqual([]);
  });

  test('exact out, tUSDT to an exact PDEX amount: the pay field is the quote, the call carries the maximum, PDEX arrives exactly', async ({ page, wallet, node }) => {
    await startConnected(page, wallet);
    await page.getByRole('button', { name: COPY['swap.flip'] }).click();
    const before = node.account(wallet.publicKey);
    const [rP, rU] = node.reserves()!;
    const amountOut = 4n * PDEX_UNIT;
    const inNeeded = must(ref.amountIn(amountOut, rU, rP));
    await receiveBox(page, 'PDEX').fill('4');
    await expect(payBox(page, 'tUSDT')).toHaveValue(field6(inNeeded, 6, 'up'));
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    await expect(review.getByText(usdt(atMost(inNeeded, BPS), 'up'), { exact: true })).toBeVisible();
    await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const inc = node.included.at(-1)!;
    expect(inc).toMatchObject({
      call: 'assetConversion.swapTokensForExactTokens', ok: true,
      args: { path: ['USDT', 'PDEX'], amountOut, amountInMax: atMost(inNeeded, BPS), keepAlive: true },
    });
    expect(eventData(inc, 'SwapExecuted')).toMatchObject({ amountIn: inNeeded, amountOut });
    await expect(page.getByText(t('swap.result.received', { amount: pdex(amountOut) }), { exact: true })).toBeVisible();
    await expect(page.getByText(t('swap.result.paid', { amount: usdt(inNeeded, 'up') }), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: COPY['swap.again'] }).click();
    const after = node.account(wallet.publicKey);
    expect(after).toMatchObject({ free: before.free + amountOut - FEE, usdt: before.usdt - inNeeded });
    await expect(balanceLine(page, usdt(after.usdt))).toBeVisible();
    await expect(balanceLine(page, pdex(after.free))).toBeVisible();
  });

  test('price protection: the price moves between the quote and inclusion, the protection message shows, only the fee is spent', async ({ page, wallet, node }) => {
    await startConnected(page, wallet);
    const before = node.account(wallet.publicKey);
    await payBox(page, 'PDEX').fill('10');
    await expect(receiveBox(page, 'tUSDT')).not.toHaveValue('');
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    const review = page.getByRole('dialog', { name: COPY['swap.reviewTitle'] });
    // Someone else's large sale lands in the same block, just before ours (about 2.5% of the pool).
    node.armFrontRun('PDEX', 50_000n * PDEX_UNIT);
    await review.getByRole('button', { name: COPY['swap.confirm'] }).click();

    await expect(page.getByText(COPY['err.priceMoved.main'], { exact: true })).toBeVisible();
    await expect(page.getByText(`${COPY['err.priceMoved.second'].split('{fee}')[0]}${pdex(FEE, 'up')}.`, { exact: false })).toBeVisible();
    const inc = node.included.at(-1)!;
    expect(inc).toMatchObject({ who: wallet.publicKey, ok: false, error: 'assetConversion.ProvidedMinimumNotSufficientForSwap', fee: FEE });
    expect(inc.events.some((e) => e.method === 'SwapExecuted')).toBe(false);
    expect(node.account(wallet.publicKey)).toEqual({ ...before, free: before.free - FEE, nonce: before.nonce + 1 });
    await page.getByRole('button', { name: COPY['swap.again'] }).click();
    await expect(balanceLine(page, pdex(before.free - FEE))).toBeVisible();
    await expect(balanceLine(page, usdt(before.usdt))).toBeVisible();
  });

  test('keep-alive: Max leaves 1 PDEX after the fee, and swapping it all keeps the account alive', async ({ page, wallet, node }) => {
    await startConnected(page, wallet);
    const before = node.account(wallet.publicKey);
    // Max needs the network fee; if that estimate never arrives the button stays off, and this says so at once.
    await expect(page.getByRole('button', { name: COPY['swap.max'] }), 'Max must be enabled once connected (the fee estimate arrived)').toBeEnabled({ timeout: 15_000 });
    await page.getByRole('button', { name: COPY['swap.max'] }).click();
    const box = payBox(page, 'PDEX');
    await expect(box).not.toHaveValue('');
    const max = units(await box.inputValue(), 12);
    expect(before.free - max - FEE).toBeGreaterThanOrEqual(ED); // the minimum stays after paying the fee
    expect(max).toBeGreaterThan(before.free - ED - 2n * FEE); // and Max is not needlessly small
    await page.getByRole('button', { name: COPY['swap.review'] }).click();
    await page.getByRole('dialog', { name: COPY['swap.reviewTitle'] }).getByRole('button', { name: COPY['swap.confirm'] }).click();
    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    expect(node.included.at(-1)).toMatchObject({ ok: true, args: { amountIn: max, keepAlive: true } });
    const after = node.account(wallet.publicKey);
    expect(after.free).toBe(before.free - max - FEE);
    expect(after.free).toBeGreaterThanOrEqual(ED);
  });
});

test.describe('pool', () => {
  // These flows advance the chain through explicit ticks and transaction inclusion.
  test.use({ blockTimeMs: 0 });
  test('add liquidity: the linked amount, review, sign, minted shares from the event, the position grows', async ({ page, wallet, node }) => {
    await startConnected(page, wallet, '/pool', COPY['nav.pool']);
    const position = page.getByRole('region', { name: COPY['pool.position.title'] });
    const before = node.account(wallet.publicKey);
    await expect(position.getByText(sharesOf(before.lp), { exact: true })).toBeVisible();
    const [rP, rU] = node.reserves()!;
    const supply = node.lpSupply();
    const pdexIn = 20n * PDEX_UNIT;
    const linked = must(ref.quote(pdexIn, rP, rU));
    await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
    await expect(page.getByRole('textbox', { name: `${COPY['pool.add.label']} tUSDT` })).toHaveValue(field6(linked, 6, 'up'));
    await page.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }).click();
    const review = page.getByRole('dialog', { name: COPY['pool.review.addTitle'] });
    await expect(review).toBeVisible();
    node.tick(); // Exercise confirmation across a new head after the review is open.
    await review.getByRole('button', { name: COPY['pool.confirmAdd'] }).click();

    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const inc = node.included.at(-1)!;
    // The minimums the call must carry, from the reference maths and the configured protection (not read back from the call).
    const planned = must(ref.addLiquidity({ desired1: pdexIn, desired2: linked, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }));
    const min1 = atLeast(planned.amount1, BPS), min2 = atLeast(planned.amount2, BPS);
    expect(inc).toMatchObject({ call: 'assetConversion.addLiquidity', ok: true,
      args: { asset1: 'PDEX', asset2: 'USDT', amount1Desired: pdexIn, amount2Desired: linked, amount1Min: min1, amount2Min: min2, mintTo: wallet.publicKey } });
    const expected = must(ref.addLiquidity({
      desired1: pdexIn, desired2: linked, min1, min2,
      reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n,
    }));
    expect(eventData(inc, 'LiquidityAdded')).toMatchObject({ amount1Provided: expected.amount1, amount2Provided: expected.amount2, lpTokenMinted: expected.minted });
    await expect(page.getByText(t('pool.result.sharesReceived', { shares: sharesOf(expected.minted) }), { exact: true })).toBeVisible();
    const after = node.account(wallet.publicKey);
    expect(after).toMatchObject({ lp: before.lp + expected.minted, free: before.free - expected.amount1 - FEE, usdt: before.usdt - expected.amount2 });
    await page.getByRole('button', { name: COPY['pool.again'] }).click();
    await expect(position.getByText(sharesOf(after.lp), { exact: true })).toBeVisible();
  });

  test('add liquidity, price moved: a sale lands first, the chain refuses the deposit on the app\'s minimum, only the fee is spent', async ({ page, wallet, node }) => {
    await startConnected(page, wallet, '/pool', COPY['nav.pool']);
    const before = node.account(wallet.publicKey);
    const [rP, rU] = node.reserves()!;
    const pdexIn = 20n * PDEX_UNIT;
    const linked = must(ref.quote(pdexIn, rP, rU));
    const planned = must(ref.addLiquidity({ desired1: pdexIn, desired2: linked, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply: node.lpSupply(), minBalance1: ED, minBalance2: 1n }));
    await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
    await expect(page.getByRole('textbox', { name: `${COPY['pool.add.label']} tUSDT` })).toHaveValue(field6(linked, 6, 'up'));
    await page.getByRole('button', { name: COPY['pool.cta.reviewAdd'] }).click();
    const review = page.getByRole('dialog', { name: COPY['pool.review.addTitle'] });
    node.armFrontRun('PDEX', 50_000n * PDEX_UNIT); // about 2.5% of the pool, more than the protection allows
    await review.getByRole('button', { name: COPY['pool.confirmAdd'] }).click();

    await expect(page.getByText(COPY['err.addPriceMoved.main'], { exact: true })).toBeVisible();
    expect(node.included.at(-1)).toMatchObject({ call: 'assetConversion.addLiquidity', who: wallet.publicKey, ok: false, error: 'assetConversion.AssetTwoDepositDidNotMeetMinimum', fee: FEE,
      args: { amount1Min: atLeast(planned.amount1, BPS), amount2Min: atLeast(planned.amount2, BPS) } });
    expect(node.account(wallet.publicKey)).toEqual({ ...before, free: before.free - FEE, nonce: before.nonce + 1 });
  });

  test('remove liquidity: half the shares back for both tokens, the position shrinks', async ({ page, wallet, node }) => {
    await startConnected(page, wallet, '/pool', COPY['nav.pool']);
    const position = page.getByRole('region', { name: COPY['pool.position.title'] });
    const before = node.account(wallet.publicKey);
    await expect(position.getByText(sharesOf(before.lp), { exact: true })).toBeVisible();
    const [rP, rU] = node.reserves()!;
    const supply = node.lpSupply();
    await page.getByRole('radio', { name: COPY['pool.tab.remove'] }).check();
    await page.getByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }).check();
    await page.getByRole('button', { name: COPY['pool.cta.reviewRemove'] }).click();
    await page.getByRole('dialog', { name: COPY['pool.review.removeTitle'] }).getByRole('button', { name: COPY['pool.confirmRemove'] }).click();

    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    const burn = before.lp / 2n;
    const back = must(ref.removeLiquidity({ burn, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }));
    const inc = node.included.at(-1)!;
    expect(inc).toMatchObject({ call: 'assetConversion.removeLiquidity', ok: true,
      args: { lpTokenBurn: burn, amount1MinReceive: atLeast(back.amount1, BPS), amount2MinReceive: atLeast(back.amount2, BPS), withdrawTo: wallet.publicKey } });
    expect(eventData(inc, 'LiquidityRemoved')).toMatchObject({ amount1: back.amount1, amount2: back.amount2, lpTokenBurned: burn });
    await expect(page.getByText(t('pool.result.sharesReturned', { shares: sharesOf(burn) }), { exact: true })).toBeVisible();
    const after = node.account(wallet.publicKey);
    expect(after).toMatchObject({ lp: before.lp - burn, free: before.free + back.amount1 - FEE, usdt: before.usdt + back.amount2 });
    await page.getByRole('button', { name: COPY['pool.again'] }).click();
    await expect(position.getByText(sharesOf(after.lp), { exact: true })).toBeVisible();
  });
});

// The 320 px and axe checks of app.spec.ts, here with a connected wallet on
// the live forms (quote, review sheet, deposit), at phone and tablet widths.
const VIEWPORTS = [{ width: 320, height: 700 }, { width: 768, height: 1024 }] as const;

async function noHorizontalScroll(page: Page, what: string): Promise<void> {
  const w = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect(w.page, `${what}: page is ${w.page}px wide in a ${w.viewport}px window`).toBeLessThanOrEqual(w.viewport);
  expect(w.body, `${what}: body is ${w.body}px wide in a ${w.viewport}px window`).toBeLessThanOrEqual(w.viewport);
}

async function axeClean(page: Page, what: string): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${what}: ${v.id} (${v.impact}): ${v.help} [${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join('; ')}]`)).toEqual([]);
}

test.describe('layout with a connected wallet: no horizontal scroll, no serious or critical axe finding', () => {
  for (const vp of VIEWPORTS) {
    test(`Swap with a quote and the review sheet at ${vp.width}x${vp.height}`, async ({ page, wallet }) => {
      await page.setViewportSize(vp);
      await startConnected(page, wallet);
      await payBox(page, 'PDEX').fill('10');
      await expect(receiveBox(page, 'tUSDT')).not.toHaveValue('');
      await expect(page.getByRole('button', { name: COPY['swap.review'] })).toBeEnabled();
      await noHorizontalScroll(page, 'swap form');
      await axeClean(page, 'swap form');
      await page.getByRole('button', { name: COPY['swap.review'] }).click();
      await expect(page.getByRole('dialog', { name: COPY['swap.reviewTitle'] })).toBeVisible();
      await noHorizontalScroll(page, 'review sheet');
      await axeClean(page, 'review sheet');
    });

    test(`Pool with a position and a deposit typed at ${vp.width}x${vp.height}`, async ({ page, wallet, node }) => {
      await page.setViewportSize(vp);
      await startConnected(page, wallet, '/pool', COPY['nav.pool']);
      await expect(page.getByRole('region', { name: COPY['pool.position.title'] }).getByText(sharesOf(node.account(wallet.publicKey).lp), { exact: true })).toBeVisible();
      await page.getByRole('textbox', { name: `${COPY['pool.add.label']} PDEX` }).fill('20');
      await expect(page.getByRole('button', { name: COPY['pool.cta.reviewAdd'] })).toBeEnabled();
      await expect(page.getByRole('button', { name: COPY['pool.cta.reviewAdd'] })).toHaveCSS('transition-property', 'none');
      await noHorizontalScroll(page, 'pool deposit');
      await axeClean(page, 'pool deposit');
    });
  }
});
