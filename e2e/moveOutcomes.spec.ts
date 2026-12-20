// #225. A token permission is a separate step. A failure alone cannot tell us whether a fee was charged.
import { COPY } from '../src/copy/en.ts';
import { movesKey } from '../src/features/bridge/shared.ts';
import { activityFilterFixture } from './support/activityFilterFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { connection, open } from './support/fixtures.ts';
import { connectWallet, expect, NET, test } from './support/flowFixtures.ts';
import { captureWarning } from './support/screenVisibility.ts';

const scenarios = [
  ['saved steps without a reference', ['unknown']],
  ['saved permission and failed move', ['approved', 'failed']],
  ['saved unreadable and cancelled moves', ['unreadable', 'cancelled']],
] as const;

for (const [title, states] of scenarios) for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`${title} at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    const { move, moves } = activityFilterFixture(wallet.address, false, true);
    const approval = moves.find(row => row.approval)!;
    const incoming = moves.find(row => row.form.direction === 'in' && !row.approval)!;
    const records = states[0] === 'unknown' ? [
      { ...approval, hash: null, state: 'unknown' },
      { ...move, hash: null, state: 'unknown', route: { ...move.route, contract: `0x${'99'.repeat(20)}` } },
    ] : states[0] === 'approved' ? [approval, { ...move, state: 'failed' }] : [
      { ...move, state: 'unreadable', sourceBlock: 12 },
      { ...incoming, state: 'failed', ended: 'cancelled', replacement: { original: incoming.hash, by: `0x${'ee'.repeat(32)}` } },
    ];
    await page.addInitScript(({ key, records }) => localStorage.setItem(key, JSON.stringify(records)), { key: movesKey(NET.id), records });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    if (states[0] === 'unknown') {
      const rows = history.locator('.move-history > li');
      const permission = rows.filter({ has: page.getByLabel(COPY['move.recoverHash']) });
      const saved = rows.filter({ hasText: COPY['move.pinMismatch'] });
      await expect(rows.locator('.move-state[data-state="unknown"]')).toHaveCount(2);
      await expect(permission.locator('.activity-amounts')).toHaveCount(0);
      await expect(saved.getByLabel(COPY['move.recoverHash'])).toHaveCount(0);
      const recipient = permission.locator('dl > div').filter({ hasText: approval.recipient });
      const field = permission.getByRole('textbox', { name: COPY['move.recoverHash'] });
      const feedback = permission.getByRole('status', { name: COPY['move.checkStatus'] });
      await expect(recipient.locator('.move-address')).toHaveText(approval.recipient);
      await expect(permission.getByRole('button', { name: COPY['move.recheck'] })).toBeDisabled();
      await expect(feedback).toHaveText(COPY['move.check.missing']);
      await field.focus();
      await expect(field).toBeFocused();
      await captureWarning(recipient, info, `planned-${width}-${scale}x.png`);
      await captureWarning(permission.locator('form label'), info, `recovery-${width}-${scale}x.png`);
      await captureWarning(feedback, info, `missing-${width}-${scale}x.png`);
      await captureWarning(permission.locator('.move-state'), info, `permission-${width}-${scale}x.png`);
      await captureWarning(saved.getByText(COPY['move.pinMismatch']), info, `untracked-${width}-${scale}x.png`);
    } else for (const state of states) {
      const status = history.locator(`.move-state[data-state="${state}"]`);
      await expect(status).toContainText(COPY[`move.state.${state}`]);
      await expect(status).toHaveAttribute('role', 'status');
      await captureWarning(status, info, `outcome-${state}-${width}-${scale}x.png`);
      if (state === 'unreadable') {
        const row = history.locator('.move-progress').filter({ has: page.locator('[data-state="unreadable"]') });
        const position = row.locator('dl > div').filter({ hasText: COPY['move.sourcePosition'] }).locator('dd');
        await expect(position).toHaveText('#12');
        expect(await position.evaluate(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }), 'Keep the position number on one line').toBe(1);
      }
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}

for (const kind of ['tracked', 'missing'] as const) for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`backup references ${kind} before recheck at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    const { move, moves } = activityFilterFixture(wallet.address, false, true);
    const incoming = moves.find(row => row.form.direction === 'in' && !row.approval)!;
    const approval = moves.find(row => row.approval)!;
    const backup = { v: 2, network: NET.id, activity: [], moves: kind === 'missing' ? [
      { ...incoming, state: 'source', replacement: { original: incoming.hash, by: null } },
      { ...approval, state: 'source', evmNonce: { nonce: 7, since: 150 }, replacement: { original: approval.hash, by: null } },
    ] : [
      { ...incoming, state: 'failed', ended: 'cancelled', replacement: { original: incoming.hash, by: `0x${'ee'.repeat(32)}` } },
      { ...approval, state: 'source', replacement: { original: `0x${'dd'.repeat(32)}`, by: approval.hash } },
    ] };
    // Wait for the saved move to load before importing into Activity.
    await page.addInitScript(({ key, row }) => localStorage.setItem(key, JSON.stringify([row])),
      { key: movesKey(NET.id), row: { ...move, state: 'failed' } });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await expect(page.getByText(move.hash, { exact: true })).toBeVisible();
    await page.getByLabel(COPY['activity.import'], { exact: true }).setInputFiles({
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    const rows = page.locator('.move-history > li');
    const original = rows.filter({ hasText: incoming.hash });
    const changed = rows.filter({ hasText: approval.hash });
    await expect(original.locator('.move-state[data-state="unchecked"]')).toContainText(COPY['move.state.unchecked']);
    await expect(changed.locator('.move-state[data-state="unchecked"]')).toContainText(COPY['move.state.unchecked']);
    if (kind === 'missing') {
      for (const [row, key] of [[original, 'move.referenceUnseen'], [changed, 'move.replacedUnknown']] as const) {
        await expect(row.getByLabel(COPY['move.recoverHash'])).toBeVisible();
        const warning = row.locator('.issue-block').filter({ hasText: COPY[key] });
        await captureWarning(warning, info, `${key}-${width}-${scale}x.png`);
      }
    } else {
      await captureWarning(original.locator('.move-state[data-state="unchecked"]'), info, `original-${width}-${scale}x.png`);
      await captureWarning(changed.getByText(COPY['move.replacedFollowing']), info, `changed-${width}-${scale}x.png`);
    }
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
    expect(await original.getByText(COPY['move.replacedFollowing']).count()).toBe(0);
  });
}

for (const [width, scale] of [[1280, 1], [1280, 2], [320, 1], [320, 2]] as const) {
  test(`untracked saved deliveries at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (scale > 1) await enlarge(page, scale, false, true);
    const { move } = activityFilterFixture(wallet.address);
    const row = { ...move, state: 'delivery', timeoutSeconds: 0, commitment: `0x${'44'.repeat(32)}`,
      route: { ...move.route, contract: `0x${'99'.repeat(20)}` } };
    await page.addInitScript(({ key, row }) => localStorage.setItem(key, JSON.stringify([row])), { key: movesKey(NET.id), row });
    await open(page, '/', COPY['nav.swap']);
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
    await connectWallet(page, wallet);
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    const history = page.getByRole('region', { name: COPY['move.historyTitle'] });
    await expect(history.getByText(COPY['move.pinMismatch'])).toBeVisible();
    await expect(history.getByRole('button', { name: COPY['move.recheck'] })).toHaveCount(0);
    await expect(history.getByRole('link', { name: COPY['help.q.noDeadline'] })).toHaveAttribute('href', '#/help');
    await captureWarning(history.locator('.move-state[data-state="delivery"]'), info, `delivery-${width}-${scale}x.png`);
    await captureWarning(history.locator('p').filter({ hasText: '0xabababab' }), info, `advice-${width}-${scale}x.png`);
    expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0);
    expect(watch.strayRequests).toEqual([]); expect(watch.pageErrors).toEqual([]);
  });
}
