import type { Locator, TestInfo } from '@playwright/test';
import { expect } from '@playwright/test';
import { expectUncovered } from './screenVisibility.ts';

export async function captureReference(target: Locator, info: TestInfo, name: string): Promise<void> {
  const page = target.page();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await target.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expectUncovered(target);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach(name + '.png', {
    body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
  });
}
