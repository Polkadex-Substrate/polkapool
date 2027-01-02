import type { Locator } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { COPY, t } from '../src/copy/en.ts';
import { captureWarning, expectUncovered } from './support/screenVisibility.ts';
import { enlarge } from './support/enlarge.ts';
import { loadFixture } from './support/fakeChain.ts';
import { connection, expect, open } from './support/fixtures.ts';
import { connectWallet, NET, test } from './support/flowFixtures.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { bridgeAddressFixture } from './support/bridgeAddressFixture.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';
import { directionButton, movePanels, pickDirection } from './support/direction.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

const routeNames = { local: 'PDEX', remote: 'tUSDT', chain: 'Sepolia', network: 'Polkadex testnet' };
const routeSizes = [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const;
for (const scenario of ['halt', 'swapsClosed'] as const) for (const [width, scale] of routeSizes) {
  const prefix = scenario === 'halt' ? '' : 'swap-';
  test(`paused pairs explain the unavailable step at ${width}px and ${scale}x text (${scenario})`, async ({ page, statusHost, wallet, node, watch }, info) => {
    statusHost.scenario = scenario;
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const group = page.getByText(COPY['route.group'], { exact: true });
    await group.focus(); await page.keyboard.press('Enter');
    const choices = page.locator('.guided-routes').getByRole('radio');
    await expect(choices).toHaveCount(2);
    const lines = [t('route.buyLine', routeNames), t('route.sellLine', routeNames)];
    for (const [index, choice] of (await choices.all()).entries()) {
      await expect(choice).toBeDisabled();
      await expect(choice).toHaveAccessibleDescription(`${lines[index]} Closed. ${scenario === 'halt' ? 'You cannot send tokens in this direction right now.' : COPY['route.blocked.swap']}`);
    }
    await page.keyboard.press('Tab');
    const status = page.getByRole('link', { name: COPY['move.statusLink'] });
    await expect(status).toBeFocused();
    await expect(status).toHaveAttribute('href', '#/status');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Sticky elements can obscure a full-page capture after Tab scrolls.
    await page.evaluate(() => document.fonts.ready);
    expect(await status.evaluate(link => [...link.getClientRects()].every(r =>
      link.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))))).toBe(true);
    await info.attach(`${prefix}status-focus-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
    // At double size the sticky header can cover the top of a centered warning.
    const capturePair = async (paragraphs: Locator, name: string) => {
      await expect(paragraphs).toHaveCount(2);
      for (const [index, paragraph] of (await paragraphs.all()).entries()) {
        await paragraph.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const top = await page.getByRole('banner').evaluate(el => el.getBoundingClientRect().bottom);
        await paragraph.evaluate((el, header) => {
          const gap = el.getBoundingClientRect().top - header - 8;
          if (gap < 0) window.scrollBy({ top: gap, behavior: 'instant' });
        }, top);
        await expectUncovered(paragraph);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await info.attach(`${name}-${index}-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
      }
    };
    await capturePair(page.locator('.guided-routes [id$="-closed"]'), `${prefix}paused-pair`);
    const swap = page.locator('#swap-issue');
    await expect(swap.locator('p')).toHaveText(['You cannot start this swap right now.', COPY['status.paused.second']]);
    await capturePair(swap.locator('p'), `${prefix}paused-card`);
    if (scenario === 'halt') {
      await page.getByRole('button', { name: COPY['move.across'] }).click();
      const networks = directionButton(page);
      await expect(networks).toHaveAccessibleDescription('Both ways are closed. ' + COPY['status.dir.why.halt'] + ' Help with moves');
      await expect(networks).toHaveAttribute('aria-disabled', 'true');
      await captureWarning(page.locator('.move-card form > .note').first(), info, `networks-closed-${width}-${scale}x.png`);
      await page.getByRole('link', { name: 'Help with moves' }).press('Enter');
      await expect(page.getByText('Why is a move on hold?')).toBeFocused();
      await open(page, '/pool', COPY['nav.pool']);
      const pool = page.locator('#pool-issue');
      const deposit = 'You cannot add funds to the pool right now.';
      await expect(pool.locator('p')).toHaveText([deposit, COPY['status.paused.second']]);
      await capturePair(pool.locator('p'), 'pool-paused-card');
      const withdraw = page.getByRole('radio', { name: COPY['pool.tab.remove'] });
      await withdraw.check();
      await expect(withdraw).toBeChecked();
      await expect(pool).not.toContainText(deposit);
      await expect(pool).not.toContainText(COPY['status.paused.second']);
    } else {
      await page.getByRole('button', { name: COPY['move.across'] }).click();
      await expect(directionButton(page)).not.toHaveAttribute('aria-disabled');
      await expect(page.getByRole('combobox', { name: 'From Sepolia' })).toBeEnabled();
      await pickDirection(page, 'out');
      await expect(page.getByRole('combobox', { name: 'To Sepolia' })).toBeEnabled();
      await page.locator('.move-details > summary').click();
      await expect(page.getByRole('checkbox', { name: /First swap/ })).toBeDisabled();
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

for (const [width, scale] of routeSizes) {
  test(`guided choices follow keyboard selection at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    const group = page.getByText(COPY['route.group'], { exact: true });
    await group.focus(); await page.keyboard.press('Enter');
    const choices = page.getByRole('group', { name: COPY['route.choose'], exact: true });
    await expect(choices).toHaveAccessibleDescription(COPY['route.linked']);
    const names = routeNames;
    const buy = choices.getByRole('radio', { name: 'Buy PDEX', exact: true }), sell = choices.getByRole('radio', { name: 'Sell PDEX', exact: true });
    await expect(buy).toHaveAccessibleDescription(t('route.buyLine', names));
    await expect(sell).toHaveAccessibleDescription(t('route.sellLine', names));
    const capture = async (state: string, text: string) => {
      const target = page.getByText(text, { exact: true });
      await expect(target).toBeVisible();
      const top = await page.evaluate(() => window.scrollY);
      await captureWarning(target, info, `guided-${state}-${width}-${scale}x.png`);
      await page.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), top);
    };
    await capture('hint', COPY['route.linked']);
    await expect(buy).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(buy).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByRole('heading', { name: 'Buy PDEX with tUSDT on Sepolia' })).toBeVisible();
    await capture('buy', t('route.buyIntro', names));
    await expect(buy).toBeChecked();
    await expect(buy).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(sell).toBeChecked();
    await expect(sell).toBeFocused();
    await expectUncovered(sell);
    await expect(buy).not.toBeChecked();
    await expect(page.getByRole('heading', { name: 'Sell PDEX for tUSDT on Sepolia' })).toBeVisible();
    await capture('sell', t('route.sellIntro', names));
    await page.keyboard.press('Escape');
    await expect(sell).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => document.fonts.ready);
    await choices.locator('legend').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expectUncovered(choices.locator('legend'));
    for (const [index, field] of (await choices.locator('label').all()).entries()) {
      // Centre each choice in the space below the sticky header.
      const header = await page.getByRole('banner').evaluate(el => el.getBoundingClientRect().height);
      await field.evaluate((el, height) => {
        const rect = el.getBoundingClientRect();
        window.scrollBy({ top: rect.top + (rect.height - innerHeight - height) / 2, behavior: 'instant' });
      }, header);
      await expectUncovered(field);
      expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // The Feedback tab never covers a choice (#536).
      const [choice, tab] = [(await field.boundingBox())!, (await page.locator('.feedback-tab').boundingBox())!];
      expect(choice.x + choice.width).toBeLessThanOrEqual(tab.x);
      await info.attach(`guided-${index}-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2]] as const) {
  test(`transfer balances follow keyboard selection at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    const field = (name: string) => page.getByRole('combobox', { name, exact: true });
    await field('From Sepolia').focus();
    await page.keyboard.press('End');
    await expect(field('To Polkadex testnet')).toHaveValue('USDT');
    await pickDirection(page, 'out');
    const from = field('From Polkadex testnet'), to = field('To Sepolia');
    await expect(from).toHaveValue('USDT');
    await expect(to).toHaveValue('USDT');
    await to.focus(); await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: COPY['move.connectEthereum'], exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.recipient-choice button')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.move-details > summary')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const first = page.getByRole('checkbox', { name: /First swap/ });
    await expect(first).toBeFocused();
    await page.keyboard.press('Space');
    await expect(from).toHaveValue('PDEX');
    await expect(to).toHaveValue('USDT');
    await expect(page.getByLabel('Amount of PDEX')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(first).toBeChecked();
    await page.evaluate(() => document.fonts.ready);
    for (const [index, control] of [from, to, first].entries()) {
      const label = control.locator('..');
      await label.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(label);
      await info.attach(`transfer-${index}.png`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

for (const [width, scale] of routeSizes) {
  test(`the arrow switches networks by keyboard at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // measure the arrow at rest, wherever the pointer is
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    const arrow = directionButton(page);
    await arrow.focus();
    await page.evaluate(() => document.fonts.ready);
    const ethereum = COPY['move.connectEthereum'], polkadex = COPY['move.connectPolkadex'];
    for (const [value, now, next] of [
      ['out', 'Polkadex testnet to Sepolia', 'Sepolia to Polkadex testnet'], ['in', 'Sepolia to Polkadex testnet', 'Polkadex testnet to Sepolia'],
    ] as const) {
      await page.keyboard.press('Enter');
      await expect(movePanels(page)).toHaveAttribute('data-direction', value);
      await expect(arrow).toBeFocused();
      await expect(arrow).toHaveAccessibleName(t('move.switch', { direction: next }));
      await expect(page.locator('.move-switched')).toHaveText(`Now ${now}.`);
      await arrow.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(arrow);
      const box = (await arrow.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(await arrow.evaluate(el => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; })).toBe(true);
      await info.attach(`arrow-${value}-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
      // Tab order follows the card: From token, amount, its wallet, the arrow, To token, its wallet.
      const [from, to] = value === 'in' ? ['Sepolia', 'Polkadex testnet'] : ['Polkadex testnet', 'Sepolia'];
      const [mine, theirs] = value === 'in' ? [ethereum, polkadex] : [polkadex, ethereum];
      await page.keyboard.press('Shift+Tab');
      await expect(page.getByRole('button', { name: mine, exact: true })).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(page.getByLabel(/^Amount of/)).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      const picker = page.getByRole('combobox', { name: 'From ' + from, exact: true });
      await expect(picker).toBeFocused();
      await expect(picker.locator('+ .token-chip')).toHaveCSS('outline-style', 'solid');
      await expect(picker.locator('+ .token-chip')).toContainText(from);
      await page.keyboard.press('End');
      await expect(picker).toHaveValue('USDT');
      await expect(picker.locator('+ .token-chip')).toContainText('tUSDT');
      await page.keyboard.press('Home');
      await expect(picker).toHaveValue('PDEX');
      await arrow.focus();
      await page.keyboard.press('Tab');
      const other = page.getByRole('combobox', { name: 'To ' + to, exact: true });
      await expect(other).toBeFocused();
      await expect(other.locator('+ .token-chip')).toContainText(to);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: theirs, exact: true })).toBeFocused();
      await arrow.focus();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

test('a saved transfer keeps its direction and the arrow waits', async ({ page, wallet, node, watch }, info) => {
  const record = bridgeAddressFixture('out', wallet.address);
  await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
  await page.setViewportSize({ width: 320, height: 900 });
  await enlarge(page, 2, false);
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await page.getByRole('button', { name: COPY['move.across'] }).click();
  const arrow = directionButton(page), panels = movePanels(page);
  await expect(arrow).toHaveAttribute('aria-disabled', 'true');
  await expect(arrow).toHaveAccessibleDescription(new RegExp(COPY['move.switchBusy']));
  await arrow.press('Enter');
  await expect(panels).toHaveAttribute('data-direction', 'out');
  await expect(panels.locator('.token-name')).toHaveText(['Polkadex testnet', 'Sepolia']);
  await arrow.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expectUncovered(arrow);
  await info.attach('networks-locked.png', { body: await page.screenshot(), contentType: 'image/png' });
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
});

for (const [width, scale] of routeSizes) {
  test(`a paused continuation after reload explains why at ${width}px and ${scale}x text`, async ({ page, wallet, statusHost, node, watch }, info) => {
    statusHost.scenario = 'halt';
    const record = { ...bridgeAddressFixture('in', wallet.address), state: 'delivered' };
    await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    const next = page.getByRole('button', { name: COPY['move.continueSwap'] });
    await expect(next).toBeVisible();
    expect(await next.isDisabled()).toBe(true);
    await expect(next).toHaveAccessibleDescription(COPY['route.blocked.route']);
    const reason = page.locator('.move-card').getByText(COPY['route.blocked.route'], { exact: true });
    await page.evaluate(() => document.fonts.ready);
    // Bring the reason and the button into view together, centred in the part of the window below the sticky
    // top bar. At 320x900 with doubled text the bar is sticky and tall, so centring the reason alone can push the button below the window.
    await reason.evaluate((el, button) => {
      const bar = document.querySelector('.topbar');
      const covered = bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().bottom : 0;
      const a = el.getBoundingClientRect(), b = button.getBoundingClientRect();
      const middle = (Math.min(a.top, b.top) + Math.max(a.bottom, b.bottom)) / 2;
      window.scrollBy({ top: middle - (covered + (innerHeight - covered) / 2), behavior: 'instant' });
    }, await next.elementHandle());
    await expectUncovered(reason);
    await expectUncovered(next);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await info.attach(`paused-arrival-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}

for (const [width, scale] of routeSizes) {
  test(`arrival hands focus to the swap card at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    const record = { ...bridgeAddressFixture('in', wallet.address), state: 'delivered' };
    await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    const next = page.getByRole('button', { name: COPY['move.continueSwap'] });
    await expect(next).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    await next.focus();
    await page.keyboard.press('Enter');
    const heading = page.getByRole('heading', { name: COPY['nav.swap'], level: 2, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    await expectUncovered(heading);
    expect(await heading.evaluate(el => {
      const style = getComputedStyle(el);
      return el.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await info.attach(`arrival-focus-${width}-${scale}x.png`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: COPY['swap.settings'] })).toBeFocused();
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}

for (const [width, scale] of routeSizes) {
  test(`an earlier arrival stays out of a new Buy at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    const record = { ...bridgeAddressFixture('in', wallet.address, Date.now() - 60_000), state: 'delivered' };
    await page.addInitScript(({ key, record }) => localStorage.setItem(key, JSON.stringify([record])), { key: movesKey(NET.id), record });
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    const across = page.getByRole('button', { name: COPY['move.across'] });
    await across.focus(); await page.keyboard.press('Enter');
    const next = page.getByRole('button', { name: COPY['move.continueSwap'] });
    await expect(next).toBeEnabled();
    await page.getByText(COPY['route.group'], { exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.locator('.guided-routes').getByRole('radio', { name: 'Buy PDEX', exact: true })).toBeFocused();
    await page.keyboard.press('Space');
    const tracker = page.getByRole('list', { name: COPY['route.tracker'] });
    const legs = tracker.getByRole('listitem');
    await expect(legs.first()).toHaveAttribute('aria-current', 'step');
    await expect(legs.last()).toContainText(COPY['route.state.todo']);
    await expect(next).toHaveCount(0);
    await expect(page.getByRole('heading', { name: COPY['move.progressTitle'] })).toHaveCount(0);
    await captureWarning(tracker, info, `fresh-buy-${width}-${scale}x.png`);
    await across.focus(); await page.keyboard.press('Enter');
    await expect(next).toBeEnabled();
    expect(wallet.signed).toHaveLength(0);
    expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
  });
}
