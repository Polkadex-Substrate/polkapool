import { expect, type Page, type TestInfo } from '@playwright/test';

// Capture the actual production form against the seeded, disconnected fixture.
export async function captureSwap(page: Page, info: TestInfo, width: number, stage: string) {
  // Reset the scroll offset left by the wallet picker before capturing sticky elements.
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo({ top: 0, behavior: 'instant' })));
  const gap = await page.locator('.swap-form').evaluate(form =>
    form.querySelector('.cta-bar')!.getBoundingClientRect().top - form.querySelector('.panels')!.getBoundingClientRect().bottom);
  expect(gap, 'The action must stay below both token panels').toBeGreaterThanOrEqual(0);
  const body = await page.screenshot({ fullPage: true, animations: 'disabled' });
  await info.attach(`swap-${width}-${stage}.png`, { body, contentType: 'image/png' });
}
