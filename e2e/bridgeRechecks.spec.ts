import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../src/core/encoding/ss58.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';
import { COPY, t } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { connection, cspViolations, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { pickDirection } from './support/direction.ts';

const HASH = `0x${'ab'.repeat(32)}`;
async function seed(page: Page, account: string, missing = false, sent = { callHex: '0x4800', block: 0 }) {
  const recipient = `0x${'11'.repeat(20)}`;
  const move = { id: 'recheckmove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: sent.block, hash: missing ? null : HASH, commitment: null, callHex: sent.callHex, evmTx: null,
    approval: false, state: missing ? 'unknown' : 'source', timeoutSeconds: 3600 };
  await page.addInitScript(({ key, move }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([move]));
  }, { key: movesKey(NET.id), move });
}
async function activity(page: Page) {
  await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
  await expect(page.getByRole('region', { name: COPY['move.historyTitle'] })).toBeVisible();
}
const check = (page: Page) => page.getByRole('button', { name: COPY['move.recheck'], exact: true });
const feedback = (page: Page) => page.getByRole('status', { name: COPY['move.checkStatus'] });
// A background read may already own the controller. A busy response explicitly asks for another check.
async function pending(page: Page) {
  await expect(async () => {
    await check(page).click(); await expect(feedback(page)).toHaveText(COPY['move.check.pending'], { timeout: 2000 });
  }).toPass({ timeout: 15000 });
}

test('a saved move shows checking and pending feedback at 320 px, then resets feedback on reload', async ({ page, wallet, node, chain, watch }) => {
  await seed(page, wallet.address); await page.setViewportSize({ width: 320, height: 700 });
  let held = false;
  const queued: (() => void)[] = [], attach = chain.attach!;
  chain.attach = (send) => {
    const served = attach(send);
    return { close: () => served.close(), message(text) {
      if (held && JSON.parse(text).method === 'chain_getFinalizedHead') queued.push(() => served.message(text));
      else served.message(text);
    } };
  };
  await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
  await connectWallet(page, wallet); await activity(page); await pending(page);
  held = true;
  try {
    await check(page).focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: COPY['move.check.action'], exact: true })).toBeDisabled();
    await expect(feedback(page)).toHaveText(COPY['move.check.checking']);
    await expect.poll(() => queued.length).toBeGreaterThan(0);
  } finally { held = false; for (const release of queued.splice(0)) release(); }
  await expect(feedback(page)).toHaveText(COPY['move.check.pending']); await expect(check(page)).toBeEnabled();
  await expect(page.getByText(HASH, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include('.app').analyze()).violations).toEqual([]);
  await page.reload(); await expect(feedback(page)).toHaveText(''); await expect(page.getByText(HASH, { exact: true })).toBeVisible();
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
  expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
});

// #225. Use the same saved move to compare reference errors and edits across text sizes.
for (const [width, scale] of [[1280, 1], [320, 1], [320, 2], [1280, 2]] as const) {
  test(`Activity reference recovery at ${width}px with ${scale}x text survives reload without sending again`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (scale === 2) await enlarge(page, 2, false, true);
    const capture = async (state: string, target: Locator) => {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`reference-${state}-${width}-${scale}x.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    };
    // The transaction a wallet sent outside the app; the move names its call and block (audit UI-2).
    const placed = node.placeForeign(wallet.address);
    // Same call inside the search window, but sent by a different account.
    const other = node.placeForeign(encodeSs58(new Uint8Array(32).fill(8), b => blake2AsU8a(b, 512)));
    await seed(page, wallet.address, true, placed);
    await open(page, '/', COPY['nav.swap']); await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet); await activity(page);
    await expect(check(page)).toBeDisabled(); await expect(feedback(page)).toHaveText(COPY['move.check.missing']);
    const reference = page.getByRole('textbox', { name: COPY['move.recoverHash'] });
    await reference.fill('0x123');
    await page.getByRole('button', { name: COPY['move.recover'], exact: true }).click();
    await expect(reference).toBeFocused();
    // UI-23: the message is the field's description, not an alert (the refocus reads it once; an alert read it twice).
    const invalid = page.getByText(COPY['move.invalidReference'], { exact: true });
    await expect(invalid).toBeVisible(); await expect(invalid).not.toHaveAttribute('role', 'alert'); await expect(reference).toHaveAttribute('aria-invalid', 'true');
    await expect(reference).toHaveAttribute('aria-describedby', (await invalid.getAttribute('id'))!);
    await capture('invalid', invalid);
    await expect(check(page)).toBeDisabled();
    await reference.fill(HASH); await expect(invalid).toHaveCount(0); await reference.press('Enter');
    const missing = page.getByText(COPY['move.referenceNotFound'], { exact: true });
    await expect(missing).toBeVisible(); await expect(missing).not.toHaveAttribute('role', 'alert'); await expect(reference).toHaveValue(HASH); await expect(reference).toBeFocused();
    await expect(reference).toHaveAttribute('aria-describedby', (await missing.getAttribute('id'))!);
    await capture('missing', missing);
    await expect(check(page)).toBeDisabled();
    await reference.fill(other.hash); await expect(missing).toHaveCount(0); await reference.press('Enter');
    const mismatch = page.getByText(COPY['move.referenceOther'], { exact: true });
    await expect(mismatch).toBeVisible(); await expect(mismatch).not.toHaveAttribute('role', 'alert');
    await expect(reference).toHaveValue(other.hash); await expect(reference).toBeFocused();
    await expect(reference).toHaveAttribute('aria-invalid', 'true');
    await expect(reference).toHaveAttribute('aria-describedby', (await mismatch.getAttribute('id'))!);
    await expect(check(page)).toBeDisabled();
    await capture('mismatch', mismatch);
    await reference.fill(`  ${placed.hash}  `); await expect(mismatch).toHaveCount(0);
    await reference.focus();
    // Check synthetic composition cancellation before a real Enter submits.
    expect(await reference.evaluate((field) => field.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', isComposing: true, bubbles: true, cancelable: true,
    })))).toBe(false);
    await expect(reference).toHaveValue(`  ${placed.hash}  `); await expect(reference).toBeFocused();
    await expect(check(page)).toBeDisabled();
    await reference.press('Enter');
    await expect(check(page)).toBeEnabled(); await pending(page);
    await capture('source', page.getByText(COPY['move.state.source']));
    const change = page.getByRole('button', { name: COPY['move.changeReference'], exact: true });
    await expect(change).toBeVisible();
    await page.reload(); await expect(check(page)).toBeEnabled(); await expect(feedback(page)).toHaveText('');
    await expect(page.getByText(placed.hash, { exact: true })).toBeVisible();
    // Open a new draft, then keep the original without submitting the draft.
    await change.press('Enter');
    await expect(reference).toBeFocused();
    await reference.fill(HASH);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: COPY['move.recover'], exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    const keep = page.getByRole('button', { name: COPY['move.keepReference'], exact: true });
    await expect(keep).toBeFocused();
    await expect(keep).toHaveCSS('outline-style', 'solid');
    await capture('keep', keep);
    await page.keyboard.press('Enter');
    await expect(reference).toHaveCount(0);
    await expect(change).toBeFocused();
    await expect(page.getByText(placed.hash, { exact: true })).toBeVisible();
    await expect(change).toHaveCSS('outline-style', 'solid');
    await capture('change', change);
    await page.reload(); await expect(check(page)).toBeEnabled(); await expect(feedback(page)).toHaveText('');
    await expect(page.getByText(placed.hash, { exact: true })).toBeVisible();
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]); expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  });
}

// #225. Hold the in-memory chain response until the waiting control is visible.
for (const flow of ['route', 'saved', 'reference', 'busy'] as const) {
  const sizes = [[1280, 1], [320, 1], [320, 2]] as const;
  const saved = flow === 'saved' || flow === 'busy';
  for (const [width, scale] of flow === 'busy' ? [...sizes, [1280, 2] as const] : sizes) {
    test(`Move waits for ${flow} at ${width}px with ${scale}x text`, async ({ page, chain, node, wallet, watch }, info) => {
      await page.setViewportSize({ width, height: 900 });
      if (scale === 2) await enlarge(page, 2, false, true);
      if (flow !== 'route') await seed(page, wallet.address, flow === 'reference');
      const method = flow === 'reference' ? 'chain_getBlock' : 'chain_getFinalizedHead';
      const attach = chain.attach!, queued: Array<() => void> = [];
      let held = false;
      chain.attach = send => {
        const served = attach(send);
        return { close: () => served.close(), message(text) {
          if (held && JSON.parse(text).method === method) queued.push(() => served.message(text));
          else served.message(text);
        } };
      };
      await open(page, '/', COPY['nav.swap']);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      const reference = page.getByRole('textbox', { name: COPY['move.recoverHash'] });
      if (flow === 'route') {
        await page.getByRole('button', { name: COPY['move.across'], exact: true }).click();
        await pickDirection(page, 'out');
        await page.locator('.move-details > summary').click();
        await page.getByRole('checkbox', { name: /First swap/ }).check();
        await page.getByLabel('Amount of tUSDT').fill('10');
        await page.getByRole('button', { name: 'Send to another address' }).click();
        await page.getByLabel(t('move.recipient', { chain: NET.bridge!.chainName })).fill('0x' + '12'.repeat(20));
      } else {
        await activity(page);
        if (saved) await pending(page);
        else await reference.fill(HASH);
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const trigger = flow === 'reference' ? reference : saved ? check(page)
        : page.getByRole('button', { name: COPY['move.startSwap'], exact: true });
      const wait = page.getByRole('button', { name: COPY[flow === 'route' ? 'move.checking' : 'move.check.action'], exact: true });
      held = true;
      try {
        await trigger.press('Enter');
        await expect(wait).toBeDisabled();
        await expect.poll(() => queued.length).toBeGreaterThan(0);
        if (saved) await expect(feedback(page)).toHaveText(COPY['move.check.checking']);
        if (flow === 'reference') await expect(reference).toHaveJSProperty('readOnly', true);
        await wait.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expectUncovered(wait);
        expect(await wait.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
        if (flow === 'busy') {
          // Filtering remounts the row without ending its in-flight network read.
          const search = page.getByRole('searchbox', { name: COPY['activity.search'] });
          await search.fill('no-match');
          await expect(feedback(page)).toHaveCount(0);
          await search.clear();
          await expect(feedback(page)).toHaveText('');
          await check(page).press('Enter');
          await expect(feedback(page)).toHaveText(COPY['move.check.busy']);
          await expect(check(page)).toBeFocused();
          // Center the focused control so a tall message does not push its ring under the sticky header.
          await check(page).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await expectUncovered(feedback(page));
          await expect(check(page)).toHaveCSS('outline-style', 'solid');
          await expectUncovered(check(page));
          const headerBottom = await page.getByRole('banner').evaluate(el => el.getBoundingClientRect().bottom);
          const clearance = await check(page).evaluate((el, top) => {
            const box = el.getBoundingClientRect(), style = getComputedStyle(el);
            const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
            return Math.min(box.top - top, box.left, innerWidth - box.right, innerHeight - box.bottom) - ring;
          }, headerBottom);
          expect(clearance, 'The whole retry focus ring must fit below the header and inside the screenshot').toBeGreaterThanOrEqual(0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
        await info.attach(flow, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      } finally {
        held = false;
        for (const release of queued.splice(0)) release();
      }
      await expect(wait).toHaveCount(0);
      if (flow === 'busy') {
        await expect(feedback(page)).toHaveText(COPY['move.check.busy']);
        await pending(page);
        await expect(page.getByText(HASH, { exact: true })).toBeVisible();
      }
      if (flow === 'saved') await expect(feedback(page)).toHaveText(COPY['move.check.pending']);
      if (flow === 'reference') await expect(page.getByText(COPY['move.referenceNotFound'], { exact: true })).toBeVisible();
      expect(wallet.signed).toHaveLength(0);
      expect(node.included).toHaveLength(0);
      expect(watch.strayRequests).toEqual([]);
      expect(watch.pageErrors).toEqual([]);
    });
  }
}
