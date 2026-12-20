import { expectUncovered } from './support/screenVisibility.ts';
import { enlarge } from './support/enlarge.ts';
import { COPY } from '../src/copy/en.ts';
import { connection, cspViolations } from './support/fixtures.ts';
import { connectWallet, expect, test } from './support/flowFixtures.ts';
import { EXTENSION_KEY } from './support/wallet.ts';
import { open } from './support/fixtures.ts';
import { confirmByKeyboard, KEYBOARD_TRANSACTIONS } from './support/keyboardTransaction.ts';

// Characterization: the existing tracker owns focus after keyboard confirmation.
for (const scenario of KEYBOARD_TRANSACTIONS) {
  const sizes = scenario.kind === 'swap' ? [[320, 1], [1280, 1]] as const
    : [[320, 1], [1280, 1], [320, 2], [1280, 2]] as const;
  for (const [width, scale] of sizes) {
    test(`${scenario.kind}: keyboard confirmation focuses the result heading at ${width}px and ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
      await page.setViewportSize({ width, height: 800 });
      if (scale > 1) await enlarge(page, scale, false, true);
      await open(page, scenario.route, scenario.pageTitle);
      await expect(connection(page, COPY['network.connection.connected'])).toBeVisible();
      await connectWallet(page, wallet);
      await confirmByKeyboard(page, scenario.kind);
      await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
      const heading = page.getByRole('heading', { name: scenario.title, exact: true });
      await expect(heading).toBeFocused();
      // Check before any screenshot scrolling. Focus can land behind the sticky banner.
      const banner = await page.getByRole('banner').boundingBox();
      const title = await heading.boundingBox();
      expect(title!.y).toBeGreaterThan(banner!.y + banner!.height);
      expect(title!.y + title!.height).toBeLessThan(800);
      await expect(heading).toHaveAttribute('tabindex', '-1');
      expect(await heading.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
      await expect(page.locator('.tracker-status')).toHaveAttribute('aria-live', 'polite');
      if (scenario.kind !== 'swap') {
        expect(await heading.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await info.attach(`pool-${scenario.kind}-${width}-${scale}x.png`, {
          body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
        });
      }
      expect(wallet.signed).toHaveLength(1);
      expect(node.included).toHaveLength(1);
      expect(node.included[0]).toMatchObject({ call: scenario.call, ok: true, who: wallet.publicKey });
      expect(watch.pageErrors).toEqual([]);
      expect(watch.consoleErrors).toEqual([]);
      expect(watch.strayRequests).toEqual([]);
      expect(await cspViolations(page)).toEqual([]);
    });
  }
}

for (const scale of [1, 2]) test(`a swap result preserves focus moved to navigation while the wallet is pending at ${scale}x text`, async ({ page, wallet, node, watch }, info) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.exposeFunction('__waitForTrackerFocus', () => pending);
  try {
    if (scale > 1) await enlarge(page, scale, false, true);
    await page.setViewportSize({ width: 320, height: 700 }); await page.goto('/');
    await expect(connection(page, COPY['network.connection.connected'])).toBeVisible(); await page.evaluate((key) => {
      const state = window as unknown as {
        __waitForTrackerFocus: () => Promise<void>;
        injectedWeb3: Record<string, { enable: (...args: unknown[]) => Promise<{ signer: { signPayload: (payload: unknown) => Promise<unknown> } }> }>;
      };
      const extension = state.injectedWeb3[key]!, enable = extension.enable;
      extension.enable = async (...args) => {
        const api = await enable(...args), sign = api.signer.signPayload;
        api.signer.signPayload = async (payload) => { await state.__waitForTrackerFocus(); return sign(payload); };
        return api;
      };
    }, EXTENSION_KEY);
    await connectWallet(page, wallet);
    await page.getByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }).fill('10');
    await page.getByRole('button', { name: COPY['swap.review'], exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: COPY['swap.confirm'], exact: true }).click();
    await expect(page.getByText(COPY['tx.waitingWallet'], { exact: true })).toBeVisible();
    const cancellation = page.getByText(COPY['tx.cancelInWallet'], { exact: true });
    await expect(cancellation).toBeVisible();
    await expect(cancellation).toContainText(/reject the request in your wallet/i);
    await expect(cancellation).toContainText('Nothing is sent until you approve.');
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await cancellation.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expectUncovered(cancellation);
      await info.attach(`wallet-cancel-${width}-${scale}x.png`, {
        body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png',
      });
    }
    await page.setViewportSize({ width: 320, height: 700 });
    const outside = page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true });
    await outside.focus(); await expect(outside).toBeFocused();
    release();
    await expect(page.getByText(COPY['tx.done'], { exact: true })).toBeVisible();
    await expect(cancellation).toHaveCount(0);
    await expect(outside).toBeFocused();
    await expect(page.locator('.tracker-status')).toHaveAttribute('aria-live', 'polite');
    expect(wallet.signed).toHaveLength(1); expect(node.included).toHaveLength(1);
    expect(watch.pageErrors).toEqual([]); expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]); expect(await cspViolations(page)).toEqual([]);
  } finally { release(); }
});
