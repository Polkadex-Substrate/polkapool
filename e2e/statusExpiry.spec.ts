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

// CEO decision 2026-11-26 (DECISIONS 262): a status file has no expiry, so an open page stays open.
test('an open status page stays open a day later and keeps focus: a status file has no expiry', async ({ page, statusHost }) => {
  statusHost.scenario = 'valid';
  const time = new Date(statusHost.signedAtS * 1000);
  // Start earlier so pauseAt cannot race the advancing installed clock.
  await page.clock.install({ time: new Date(time.getTime() - 3_600_000) });
  await page.clock.pauseAt(time);
  await open(page, '/status', COPY['nav.status']);
  await expect(page.locator('[data-row="pool"]')).toContainText('It holds');
  await expect(page.getByText(COPY['status.newOps.on'], { exact: true })).toBeVisible();
  const reads = statusHost.requests;
  const help = page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.help'], exact: true });
  await help.focus();
  // Move the calendar day without firing the chain's long-lived timers; this test is about status-file age.
  await page.clock.setFixedTime(new Date(time.getTime() + 86_400_000));
  // No expiry: the file still counts at once. The jump also times out the connection, so the clock must run for it to come back.
  await expect(page.locator('[data-row="file"]')).toContainText(COPY['status.file.none']);
  // Advance only the status refresh window in the project-local clock.
  await page.clock.runFor(60_000);
  await expect.poll(() => statusHost.requests).toBeGreaterThan(reads);
  await expect(page.getByText(COPY['status.newOps.on'], { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(help).toBeFocused();
  await expect(page).toHaveURL(/#\/status$/);
});
