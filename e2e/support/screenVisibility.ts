import { expect, type Locator, type TestInfo } from '@playwright/test';

// Playwright visibility alone allows off-screen content and sticky overlays.
export async function expectUncovered(target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  expect(await target.evaluate((el) => {
    const { left, width, top, bottom } = el.getBoundingClientRect();
    return [top + 2, bottom - 2].every(y => el.contains(document.elementFromPoint(left + width / 2, y)));
  }), 'The top and bottom of the capture target must be readable').toBe(true);
}

export async function captureWarning(alert: Locator, info: TestInfo, name: string): Promise<void> {
  const page = alert.page();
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
    if (edge === 'start') await info.attach(name, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png',
    });
  }
}
