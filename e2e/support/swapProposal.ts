import type { Page, TestInfo } from '@playwright/test';

// Capture the actual production form against the seeded, disconnected fixture.
export async function captureSwap(page: Page, info: TestInfo, width: number, stage: string) {
  const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
  await info.attach(`swap-${width}-${stage}.png`, { body, contentType: 'image/png' });
}
