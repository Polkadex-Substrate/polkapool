import { expect, test } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../src/core/encoding/ss58.ts';
import { TESTNET } from '../src/config/networks.ts';
import { COPY, t } from '../src/copy/en.ts';
import { MoveHistory } from '../src/features/bridge/MoveRecords.tsx';
import { readStoredMoves } from '../src/features/bridge/shared.ts';
import type { AppServicesValue } from '../src/ui/AppServices.tsx';
import { bridgeAddressFixture } from './support/bridgeAddressFixture.ts';
import { enlarge } from './support/enlarge.ts';
import { expectUncovered } from './support/screenVisibility.ts';

// Component capture only. The testnet build always has a bridge, but Activity
// can also show saved moves after the network configuration loses its bridge.
for (const scale of [1, 2]) {
  test(`Move history without a bridge at ${scale}x text`, async ({ page }, info) => {
    const now = Date.UTC(2026, 11, 1);
    const hash = (bytes: Uint8Array) => blake2AsU8a(bytes, 512);
    const record = bridgeAddressFixture('out', encodeSs58(new Uint8Array(32).fill(7), hash), now);
    const svc = { net: { ...TESTNET, bridge: null }, factories: { now: () => now }, hash } as AppServicesValue;
    const { records } = readStoredMoves({ getItem: () => JSON.stringify([record]) }, svc.net);
    expect(records).toHaveLength(1);
    const history = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(MoveHistory, { svc, c: null, records })));
    if (scale > 1) await enlarge(page, scale, false, true);
    const index = await (await page.request.get('/')).text();
    const css = index.match(/href="([^"]+\.css)"/)?.[1];
    if (!css) throw new Error('Missing app stylesheet');
    await page.route('**/history-fixture', route => route.fulfill({ contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${css}">
        <main class="main"><section class="card page-card">${history}</section></main>` }));
    await page.goto('/history-fixture');
    const name = t('move.historyTransfer', { asset: 'tUSDT', from: TESTNET.label, to: COPY['move.otherNetwork'] });
    const title = page.getByRole('heading', { level: 2, name: COPY['move.historyTitle'], exact: true });
    const heading = page.getByRole('heading', { level: 3, name, exact: true });
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await heading.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(title);
      await expectUncovered(heading);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await info.attach(`move-fallback-${width}-${scale}x.png`, {
        body: await page.screenshot(), contentType: 'image/png',
      });
    }
  });
}
