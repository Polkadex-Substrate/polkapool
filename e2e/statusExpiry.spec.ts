// Characterization of existing status enforcement using signed test fixtures.
// Unlike the opt-in fidelity captures, these assertions run in normal CI.
import { COPY } from '../src/copy/en.ts';
import { expect, open, test } from './support/fixtures.ts';

test('an unknown signed message closes new operations without rendering the key', async ({ page, statusHost }) => {
  statusHost.scenario = 'unknownMessage';
  await open(page, '/status', COPY['nav.status']);
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.schema']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  await expect(page.getByText('status.message.e2eUnknown', { exact: true })).toHaveCount(0);
});

test('an open status page closes operations on expiry without moving focus', async ({ page, statusHost }) => {
  statusHost.scenario = 'expiring';
  const time = new Date(statusHost.signedAtS * 1000);
  // Start earlier so pauseAt cannot race the advancing installed clock.
  await page.clock.install({ time: new Date(time.getTime() - 3_600_000) });
  await page.clock.pauseAt(time);
  await open(page, '/status', COPY['nav.status']);
  await expect(page.getByText(COPY['status.newOps.on'], { exact: true })).toBeVisible();
  const help = page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.help'], exact: true });
  await help.focus();
  await page.clock.fastForward(61_000);
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.unverified.expired']);
  await expect(page.getByText(COPY['status.newOps.off'], { exact: true })).toBeVisible();
  await expect(help).toBeFocused();
  await expect(page).toHaveURL(/#\/status$/);
});
