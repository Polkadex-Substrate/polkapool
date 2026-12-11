// "Report a problem" in a real browser (issue #200, DECISIONS 280): reached from
// the footer, used with the keyboard alone, checked with axe, and laid out at
// 320 and 390 px with all text at 150% and 200% (the way largeText.spec.ts
// emulates a phone's text setting). The site's Worker is not running under
// vite preview, so the test answers POST /api/feedback itself; nothing leaves
// the machine.
import AxeBuilder from '@axe-core/playwright';
import type { Page, Request } from '@playwright/test';
import { COPY } from '../src/copy/en.ts';
import { cspViolations, expect, open, test } from './support/fixtures.ts';

const MESSAGE = 'The swap button did nothing after I picked an amount.';

async function answerReports(page: Page, status = 204): Promise<Request[]> {
  const seen: Request[] = [];
  await page.route('**/api/feedback', async (route) => { seen.push(route.request()); await route.fulfill({ status, headers: status === 429 ? { 'Retry-After': '60' } : {} }); });
  return seen;
}

async function enlarge(page: Page, k: number): Promise<void> {
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch(), css = await response.text();
    await route.fulfill({ response, body: css.replace(/font-size:\s*([\d.]+)px/g, (_, px: string) => `font-size: ${Number(px) * k}px`) });
  });
}

test.describe('Report a problem', () => {
  test('from the Pool footer to a sent report with the keyboard alone, with exactly the attached details and no CSP problem', async ({ page, watch }) => {
    const seen = await answerReports(page);
    await open(page, '/pool', COPY['nav.pool']);
    await page.getByRole('contentinfo').getByRole('link', { name: COPY['shell.feedback'] }).focus();
    await page.keyboard.press('Enter');
    const heading = page.getByRole('heading', { level: 1, name: COPY['nav.feedback'] });
    await expect(heading).toBeFocused();
    await expect(page).toHaveTitle(new RegExp(COPY['nav.feedback']));

    const message = page.getByRole('textbox', { name: COPY['feedback.message'] });
    await page.keyboard.press('Tab');
    await expect(message).toBeFocused();
    // Send with nothing written: the box says why and keeps focus.
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: COPY['feedback.send'] })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(message).toBeFocused();
    await expect(message).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(COPY['feedback.messageShort'])).toBeVisible();
    expect(seen).toHaveLength(0);

    await page.keyboard.type(MESSAGE);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: COPY['feedback.contact'] })).toBeFocused();
    await page.keyboard.type('@polka_user');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    const done = page.getByRole('status').filter({ hasText: COPY['feedback.sent'] });
    await expect(done).toBeVisible();
    expect(await done.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    expect(seen).toHaveLength(1);
    const request = seen[0]!;
    expect(request.method()).toBe('POST');
    expect(new URL(request.url()).pathname).toBe('/api/feedback');
    expect(request.headers()['content-type']).toBe('application/json');
    const body = request.postDataJSON() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['address', 'commit', 'contact', 'message', 'network', 'route', 'supportCode', 'time', 'userAgent', 'version', 'website']);
    expect(body).toMatchObject({ message: MESSAGE, contact: '@polka_user', website: '', network: 'polkadex-testnet', route: '/pool', supportCode: null, address: null });
    expect(String(body.time)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(await cspViolations(page)).toEqual([]);
    expect(watch.pageErrors).toEqual([]);
    expect(watch.consoleErrors).toEqual([]);
    expect(watch.strayRequests).toEqual([]);
  });

  test('the limit answer is an alert with the wait, and what was written stays', async ({ page }) => {
    await answerReports(page, 429);
    await open(page, '/feedback', COPY['nav.feedback']);
    await page.getByRole('textbox', { name: COPY['feedback.message'] }).fill(MESSAGE);
    await page.getByRole('button', { name: COPY['feedback.send'] }).click();
    await expect(page.getByRole('alert')).toHaveText(COPY['feedback.limitedFor'].replace('{seconds}', '60'));
    await expect(page.getByRole('textbox', { name: COPY['feedback.message'] })).toHaveValue(MESSAGE);
  });

  test('axe finds nothing serious, before and after a validation problem', async ({ page }) => {
    await open(page, '/feedback', COPY['nav.feedback']);
    const scan = async () => {
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    expect(await scan()).toEqual([]);
    await page.getByRole('button', { name: COPY['feedback.send'] }).click();
    await expect(page.getByText(COPY['feedback.messageShort'])).toBeVisible();
    expect(await scan()).toEqual([]);
  });

  for (const width of [320, 390]) {
    for (const k of [1.5, 2]) {
      test(`at ${width} px with all text at ${k * 100}%, nothing runs off the screen and every control is whole`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await enlarge(page, k);
        await open(page, '/feedback', COPY['nav.feedback']);
        await page.getByRole('button', { name: COPY['feedback.send'] }).click();
        await expect(page.getByText(COPY['feedback.messageShort'])).toBeVisible();
        const problems = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth, out: string[] = [];
          if (document.documentElement.scrollWidth > vw + 1) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth} px on ${vw}`);
          for (const e of Array.from(document.querySelectorAll('main *'))) {
            if (e.closest('[aria-hidden="true"]')) continue; // the trap field is kept off screen on purpose
            const b = e.getBoundingClientRect();
            if (b.width <= 1 || b.height <= 1) continue;
            if (b.right > vw + 1 || b.left < -1) out.push(`${e.tagName.toLowerCase()} "${(e.textContent ?? '').trim().slice(0, 30)}" runs off screen (${Math.round(b.left)} to ${Math.round(b.right)})`);
          }
          for (const c of Array.from(document.querySelectorAll('main textarea, main input:not([tabindex="-1"]), main button'))) {
            const b = c.getBoundingClientRect();
            if (b.height < 24) out.push(`${c.tagName.toLowerCase()} is only ${Math.round(b.height)} px high`);
          }
          return out;
        });
        expect(problems).toEqual([]);
      });
    }
  }
});
