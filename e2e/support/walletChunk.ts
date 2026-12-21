import type { Page } from '@playwright/test';

/** The request pattern of the wallet-crypto chunk: the one chunk the app entry imports as index-<hash>.js. */
export async function walletChunk(page: Page): Promise<RegExp> {
  const html = await (await page.request.get('/')).text();
  const entry = /src="\.?\/?(assets\/index-[^"]+\.js)"/.exec(html)?.[1];
  if (!entry) throw new Error('the app entry script was not found in index.html');
  const js = await (await page.request.get(`/${entry}`)).text();
  const names = [...js.matchAll(/import\("\.\/(index-[^"]+\.js)"\)/g)].map((m) => m[1]!);
  if (names.length !== 1) throw new Error(`expected exactly one index-*.js dynamic import in the entry, found ${names.length}`);
  return new RegExp(`/assets/${names[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}
export const failWalletChunk = async (page: Page) => { await page.route(await walletChunk(page), (route) => route.abort('failed')); };
