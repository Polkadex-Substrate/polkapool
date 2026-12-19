import { captureReference } from './support/referenceCapture.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import AxeBuilder from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';
import { COPY, t } from '../src/copy/en.ts';
import { journeyKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { loadFixture } from './support/fakeChain.ts';
import { recoveryFixture } from './support/recoveryFixture.ts';

test.use({ chainFixture: recoveryFixture(loadFixture(fileURLToPath(new URL('../', import.meta.url)))) });

const FAILURE_KEY = 'e2e-m27-recovery-save-failure';
for (const [destination, width, scale] of [
  ['swap', 320, 1], ['swap', 320, 2], ['swap', 1280, 1], ['swap', 1280, 2],
  ['activity', 320, 1], ['activity', 320, 2], ['activity', 1280, 1], ['activity', 1280, 2],
] as const) {
  test(`${destination} warns about unreadable swap details at ${width} px with ${scale}x text`, async ({ page, context, wallet, node, watch }, info) => {
    const key = journeyKey(NET.id);
    const saved = 'unreadable swap fixture';
    await page.addInitScript(({ key, saved }) => {
      localStorage.setItem(key, saved);
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function (name) {
        if (this === localStorage && name === key) throw new DOMException('denied', 'SecurityError');
        return get.call(this, name);
      };
    }, { key, saved });
    await page.setViewportSize({ width, height: 900 });
    if (scale === 2) await enlarge(page, 2, false, true);
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('button', { name: COPY['move.across'] }).press('Enter');
    const alert = page.getByText(COPY['move.recovery.blocked'], { exact: true });
    await expect(alert).toBeVisible();
    if (destination === 'activity') {
      await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).press('Enter');
      await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
    }
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(page.getByRole('button', { name: COPY['move.recovery.retry'] })).toHaveCount(0);
    // At 320 px with doubled text, the warning can be taller than the
    // space below the sticky header. Check both ends as the reader scrolls.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const header = page.getByRole('banner');
    const top = await header.evaluate(el => el.getBoundingClientRect().bottom + 8);
    for (const edge of ['start', 'end'] as const) {
      const visible = await alert.evaluate((el, { edge, top }) => {
        const rect = el.getBoundingClientRect();
        const offset = edge === 'start' ? rect.top - top : rect.bottom - innerHeight + 8;
        window.scrollBy({ top: offset, behavior: 'instant' });
        const box = el.getBoundingClientRect();
        const y = edge === 'start' ? box.top + 2 : box.bottom - 2;
        return el.contains(document.elementFromPoint(box.left + box.width / 2, y));
      }, { edge, top });
      expect(visible, edge).toBe(true);
      if (edge === 'start') await info.attach(`unreadable-${destination}-${width}-${scale}x.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
    }
    const state = await context.storageState();
    expect(state.origins.flatMap(origin => origin.localStorage).filter(item => item.name === key)).toEqual([{ name: key, value: saved }]);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
  });

  test(`${destination} retries a late swap-reference save at ${width} px with ${scale}x text and reloads without authorizing the next transfer`, async ({ page, context, wallet, node, watch }, info) => {
    const key = journeyKey(NET.id);
    // The reference is saved only once a block of the window holds it with the swap's call and account (audit UI-2).
    const placed = node.placeForeign(wallet.address, false), HASH = placed.hash;
    const journey = { network: NET.genesisHash,
      checkpoint: { id: 'recovery1', account: wallet.address, from: 'PDEX', to: 'USDT', callHex: placed.callHex, hash: null, firstBlock: placed.block },
      form: { direction: 'out', asset: 'USDT', text: '1', recipient: '' } };
    await page.addInitScript(({ key, journey, failureKey }) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(journey));
      if (sessionStorage.getItem(failureKey) === null) sessionStorage.setItem(failureKey, '1');
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, value) {
        if (this === localStorage && k === key && sessionStorage.getItem(failureKey) === '1') throw new DOMException('test quota', 'QuotaExceededError');
        set.call(this, k, value);
      };
    }, { key, journey, failureKey: FAILURE_KEY });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 700 });
    if (scale === 2) await enlarge(page, 2, false, true);
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet); await page.getByRole('button', { name: COPY['move.across'] }).click();
    await page.getByRole('textbox', { name: COPY['move.recoverHash'] }).fill(HASH);
    await page.getByRole('textbox', { name: COPY['move.recoverHash'] }).press('Enter');
    await expect(page.getByText(COPY['move.recovery.warning'], { exact: true })).toBeVisible();
    if (destination === 'activity') {
      await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
      // The route change renders as a transition, so for a moment the Swap screen and its own warning and Retry are
      // still there. Wait for the Activity page itself, or the Retry focused below is the one about to go away.
      await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
      await expect(page.getByText(COPY['move.recovery.warning'], { exact: true })).toBeVisible();
    }
    await captureReference(page.getByText(COPY['move.recovery.warning'], { exact: true }), info, `warning-${destination}-${width}-${scale}x`);
    const copy = page.getByRole('button', { name: t('reference.copy', { reference: COPY['move.recovery.reference'] }), exact: true });
    await captureReference(copy, info, `unsaved-${destination}-${width}-${scale}x`);
    const retry = page.getByRole('button', { name: COPY['move.recovery.retry'] });
    const feedback = page.getByRole('status', { name: COPY['move.recovery.status'] });
    await expect(feedback).toHaveAttribute('aria-live', 'polite');
    await expect(feedback).toHaveText('');
    await retry.focus(); await page.keyboard.press('Enter'); await expect(feedback).toHaveText(COPY['move.recovery.failed']);
    await captureReference(feedback, info, `save-failed-${destination}-${width}-${scale}x`);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).checkpoint.hash, key)).toBeNull();
    await copy.click();
    await expect(page.getByRole('status', { name: t('reference.status', { reference: COPY['move.recovery.reference'] }) })).toHaveText(COPY['activity.copied']);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(HASH);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
    await page.evaluate((failureKey) => sessionStorage.setItem(failureKey, ''), FAILURE_KEY);
    await retry.click(); await expect(feedback).toHaveText(COPY['move.recovery.success']);
    await captureReference(feedback, info, `save-success-${destination}-${width}-${scale}x`);
    await expect(page.getByText(COPY['move.recovery.warning'], { exact: true })).toHaveCount(0);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).checkpoint.hash, key)).toBe(HASH);
    await page.reload(); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    if (destination === 'activity') {
      await expect(page.getByRole('status', { name: COPY['activity.importStatus'] })).toBeAttached();
      await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.swap'], exact: true }).click();
    }
    await page.getByRole('button', { name: COPY['move.across'] }).click();
    await expect(page.getByText(COPY['move.restoreSwap'], { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Set up a move', exact: true })).toBeDisabled();
    await expect(retry).toHaveCount(0); await expect(feedback).toHaveCount(0);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}

test('an outgoing pause explains the disabled transfer without hiding the saved swap at 320px', async ({ page, wallet, node, watch, statusHost }, info) => {
  statusHost.scenario = 'halt';
  const placed = node.placeForeign(wallet.address, false);
  const journey = { network: NET.genesisHash,
    checkpoint: { id: 'recovery1', account: wallet.address, from: 'PDEX', to: 'USDT', callHex: placed.callHex, hash: placed.hash, firstBlock: placed.block },
    form: { direction: 'out', asset: 'USDT', text: '1', recipient: '' } };
  await page.addInitScript(({ key, journey }) => localStorage.setItem(key, JSON.stringify(journey)), { key: journeyKey(NET.id), journey });
  await page.setViewportSize({ width: 320, height: 900 });
  await enlarge(page, 2, false);
  await open(page, '/', COPY['nav.swap']);
  await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet);
  await page.getByRole('button', { name: COPY['move.across'] }).click();
  const check = page.getByRole('button', { name: COPY['move.checkSwap'] });
  await expect(check).toBeEnabled();
  await check.focus();
  await expect(check).toBeFocused();
  const next = page.getByRole('button', { name: 'Set up a move', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription(COPY['route.blocked.move']);
  const reason = page.locator('.move-card').getByText(COPY['route.blocked.move'], { exact: true });
  await page.evaluate(() => document.fonts.ready);
  await reason.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expectUncovered(reason);
  await expectUncovered(next);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach('paused-outgoing.png', { body: await page.screenshot(), contentType: 'image/png' });
  expect(wallet.signed).toHaveLength(0);
  expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]);
  expect(watch.strayRequests).toEqual([]);
});

for (const [width, scale] of [[1280, 1], [320, 1], [320, 2], [1280, 2]] as const) {
  for (const saved of [false, true]) {
    test(`Staged swap recovery, ${saved ? 'saved' : 'missing'} reference, ${width}px, ${scale}x`, async ({ page, wallet, node, watch }, info) => {
      const placed = node.placeForeign(wallet.address, false);
      const journey = { network: NET.genesisHash,
        checkpoint: { id: 'recovery1', account: wallet.address, from: 'PDEX', to: 'USDT', callHex: placed.callHex,
          hash: saved ? placed.hash : null, firstBlock: placed.block },
        form: { direction: 'out', asset: 'USDT', text: '1', recipient: '' } };
      await page.addInitScript(({ key, journey }) => localStorage.setItem(key, JSON.stringify(journey)), { key: journeyKey(NET.id), journey });
      await page.setViewportSize({ width, height: 900 });
      if (scale === 2) await enlarge(page, 2, false, true);
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await page.getByRole('button', { name: COPY['move.across'] }).click();
      const check = page.getByRole('button', { name: COPY['move.checkSwap'], exact: true });
      const reference = page.getByRole('textbox', { name: COPY['move.recoverHash'] });
      await page.getByRole('button', { name: COPY['move.back'], exact: true }).focus();
      await page.keyboard.press('Tab');
      if (saved) {
        await expect(check).toBeEnabled();
        await expect(reference).toHaveCount(0);
        await expect(page.getByRole('button', { name: COPY['move.neverSent'], exact: true })).toHaveCount(0);
        await expect(page.getByText(COPY['move.neverSentNote'], { exact: true })).toHaveCount(0);
        await expect(check).toBeFocused();
      } else {
        await expect(check).toBeDisabled();
        await expect(page.getByRole('button', { name: COPY['move.neverSent'], exact: true })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(reference).toBeFocused();
        await expect(page.getByText(COPY['move.neverSentNote'], { exact: true })).toBeVisible();
      }
      const target = saved ? check : reference;
      await expect(target).toHaveCSS('outline-style', 'solid');
      await expect(target).toHaveCSS('outline-width', '2px');
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      await expect(page.getByText(COPY['move.restoreSwap'], { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: COPY['move.continuePending'], exact: true })).toBeDisabled();
      await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); return document.fonts.ready.then(() => undefined); });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`recovery-${saved ? 'saved' : 'missing'}-${width}-${scale}x.png`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
      });
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  }
}
