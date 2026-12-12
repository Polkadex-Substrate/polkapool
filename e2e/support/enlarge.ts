import type { Page } from '@playwright/test';

export async function enlarge(page: Page, k: number, navOnly: boolean, scaleRoot = false): Promise<void> {
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch(), css = await response.text();
    const body = navOnly ? `${css}\n.tabs a { font-size: ${13 * k}px !important; }`
      : css.replace(/font-size:\s*([\d.]+)px/g, (_, px: string) => `font-size: ${Number(px) * k}px`);
    await route.fulfill({ response, body: scaleRoot ? body + `html { font-size: ${k * 100}% }` : body });
  });
}
