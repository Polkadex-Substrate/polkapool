// "Report a problem" in a real browser (issue #200, DECISIONS 280): reached from
// the footer, used with the keyboard alone, checked with axe, and laid out at
// 320 and 390 px with all text at 150% and 200% (the way largeText.spec.ts
// emulates a phone's text setting). The site's Worker is not running under
// vite preview, so the test answers POST /api/feedback itself; nothing leaves
// the machine.
import { enlarge } from './support/enlarge.ts';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, Request } from '@playwright/test';
import { TESTNET } from '../src/config/networks.ts';
import { openOfficial } from './support/officialPreview.ts';
import { COPY } from '../src/copy/en.ts';
import { cspViolations, expect, open, test } from './support/fixtures.ts';

const MESSAGE = 'The swap button did nothing after I picked an amount.';

async function answerReports(page: Page, status = 204): Promise<Request[]> {
  const seen: Request[] = [];
  await page.route('**/api/feedback', async (route) => { seen.push(route.request()); await route.fulfill({ status, headers: status === 429 ? { 'Retry-After': '60' } : {} }); });
  return seen;
}

test('a backup links to a clean official form without sending a report', async ({ page }) => {
  const seen = await answerReports(page);
  await open(page, '/feedback', COPY['nav.feedback']);
  const link = page.getByRole('link', { name: 'Open the official feedback form' });
  await expect(link).toHaveAttribute('href', TESTNET.siteUrl + '#/feedback');
  await expect(link).toHaveAttribute('rel', /noreferrer/);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect(seen).toEqual([]);
});

async function tabToSend(page: Page) {
  await page.keyboard.press('Tab');
  if (await page.getByRole('button', { name: 'Take a screenshot' }).count()) {
    await expect(page.getByRole('button', { name: 'Take a screenshot' })).toBeFocused();
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: 'Attach an image' })).toBeFocused();
  await page.keyboard.press('Tab');
}

test.describe('Report a problem', () => {
  test('from the Pool footer to a sent report with the keyboard alone, with exactly the attached details and no CSP problem', async ({ page, watch }) => {
    const seen = await answerReports(page);
    await openOfficial(page, '/pool', COPY['nav.pool']);
    // #98. Keep the form chunk pending while the loading heading has focus.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/assets/FeedbackPage-*.js', async route => {
      await gate;
      await route.fallback();
    });
    const heading = page.getByRole('heading', { level: 1, name: COPY['nav.feedback'] });
    const message = page.getByRole('textbox', { name: COPY['feedback.message'] });
    try {
      await page.getByRole('contentinfo').getByRole('link', { name: COPY['shell.feedback'] }).focus();
      await page.keyboard.press('Enter');
      await expect(heading).toBeFocused();
      await expect(page).toHaveTitle(new RegExp(COPY['nav.feedback']));
      await expect(message).toHaveCount(0);
    } finally {
      release();
    }
    // The placeholder and the loaded form have the same heading text.
    await message.waitFor({ state: 'visible' });
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(message).toBeFocused();
    // Send with nothing written: the box says why and keeps focus.
    await page.keyboard.press('Tab'); await tabToSend(page);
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
    await tabToSend(page);
    await page.keyboard.press('Enter');
    const done = page.getByRole('status').filter({ hasText: COPY['feedback.sent'] });
    await expect(done).toBeVisible();
    expect(await done.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    expect(seen).toHaveLength(1);
    const request = seen[0]!;
    expect(request.method()).toBe('POST');
    expect(request.url()).toBe(TESTNET.siteUrl + 'api/feedback');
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
    await openOfficial(page, '/feedback', COPY['nav.feedback']);
    await page.getByRole('textbox', { name: COPY['feedback.message'] }).fill(MESSAGE);
    await page.getByRole('button', { name: COPY['feedback.send'] }).click();
    await expect(page.getByRole('alert')).toHaveText(COPY['feedback.limitedFor'].replace('{seconds}', '60'));
    await expect(page.getByRole('textbox', { name: COPY['feedback.message'] })).toHaveValue(MESSAGE);
  });

  test('axe finds nothing serious, before and after a validation problem', async ({ page }) => {
    await openOfficial(page, '/feedback', COPY['nav.feedback']);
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
        await openOfficial(page, '/feedback', COPY['nav.feedback'], k);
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

test('Feedback uses brand violet with white text and strokes, changing only the fill alpha on interaction', async ({ page }) => {
  await openOfficial(page, '/pool', COPY['nav.pool']);
  const tab = page.getByRole('button', { name: 'Feedback' });
  const white = 'rgb(255, 255, 255)';
  const checkPaint = async (background: string) => {
    await expect(tab).toHaveCSS('background-color', background);
    await expect(tab).toHaveCSS('opacity', '1');
    await expect(tab.locator('span')).toHaveCSS('color', white);
    await expect(tab.locator('svg path')).not.toHaveCount(0);
    for (const line of await tab.locator('svg path').all()) await expect(line).toHaveCSS('stroke', white);
  };
  await expect(tab.locator('svg')).toBeVisible();
  await checkPaint('rgb(103, 69, 210)');
  await tab.hover();
  await checkPaint('rgba(103, 69, 210, 0.92)');
  await page.mouse.down();
  await checkPaint('rgba(103, 69, 210, 0.85)');
  await page.mouse.move(0, 0);
  await page.mouse.up();
  // A literal matching the current brand colour would not follow a token change.
  await expect(page.locator('html')).toHaveCSS('--violet', /#6745d2/i);
  await tab.evaluate(el => el.style.setProperty('--violet', '#123456'));
  await checkPaint('rgb(18, 52, 86)');
});

for (const [width, height, scale] of [[320, 568, 2], [320, 600, 2], [320, 800, 1], [320, 800, 2], [390, 800, 2], [1280, 800, 1]] as const) {
  test(`feedback stays at the right edge and the keyboard opens and closes the tray at ${width}x${height}, ${scale * 100}% text`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openOfficial(page, '/pool', COPY['nav.pool'], scale, true);
    await page.evaluate(() => document.fonts.ready);
    const tab = page.getByRole('button', { name: 'Feedback' });
    const b = (await tab.boundingBox())!;
    // The wrapped sticky header can hide the icon and the first letters even
    // when the centre of the tab can still be clicked.
    expect(b.y).toBeGreaterThanOrEqual(await page.getByRole('banner').evaluate(e => e.getBoundingClientRect().bottom));
    expect(b.y + b.height).toBeLessThanOrEqual(height);
    await info.attach('feedback-tab', { body: await page.screenshot(), contentType: 'image/png' });
    expect(Math.round(b.x + b.width)).toBe(width);
    expect(await tab.evaluate(e => getComputedStyle(e).position)).toBe('fixed');
    expect(await page.locator('main button').evaluateAll((buttons, r) => buttons.some(button => {
      const box = button.getBoundingClientRect();
      return box.right > r.x && box.top < r.y + r.height && box.bottom > r.y;
    }), b)).toBe(false);
    await tab.focus();
    await expect(tab).toHaveCSS('outline', 'rgb(255, 255, 255) solid 2px');
    await expect(tab).toHaveCSS('outline-offset', '-4px');
    await page.keyboard.press('Enter');
    const tray = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(tray.getByRole('textbox', { name: COPY['feedback.message'] })).toBeVisible();
    await expect(page).toHaveURL(/#\/pool$/);
    // Loading the deferred form may finish before the slide-in animation.
    await expect.poll(() => tray.evaluate(e => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right === window.innerWidth)).toBe(true);
    await info.attach('feedback-tray', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(tray).toHaveCount(0);
    await expect(tab).toBeFocused();
  });
}

test('a real video frame is previewed in the tray and sent with the page in one request, without CSP violations', async ({ page }) => {
  const seen = await answerReports(page);
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const ctx = canvas.getContext('2d')!;
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: () => {
      const stream = canvas.captureStream(30);
      ctx.fillStyle = 'pink'; ctx.fillRect(0, 0, 640, 360);
      return Promise.resolve(stream);
    } });
  });
  await openOfficial(page, '/pool', COPY['nav.pool']);
  await page.getByRole('button', { name: 'Feedback' }).click();
  const tray = page.getByRole('dialog');
  await tray.getByRole('textbox', { name: COPY['feedback.message'] }).fill(MESSAGE);
  await tray.getByRole('button', { name: 'Take a screenshot' }).click();
  const preview = tray.getByRole('img', { name: 'Screenshot preview' });
  await expect(preview).toBeVisible();
  const src = await preview.getAttribute('src');
  expect(src).toMatch(/^data:image\/jpeg;base64,/);
  expect(seen).toHaveLength(0);
  await tray.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(tray.getByText(COPY['feedback.sent'])).toBeVisible();
  expect(seen).toHaveLength(1);
  expect(seen[0]!.postDataJSON()).toMatchObject({ screenshot: src, report: { route: '/pool', message: MESSAGE } });
  expect(await cspViolations(page)).toEqual([]);
});

for (const width of [320, 390, 521, 860, 861, 1280]) {
  test(`Feedback leaves Pool warnings, actions and wallet guidance clear while scrolling at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    if (width < 400) await enlarge(page, 2, false, true);
    await open(page, '/pool', COPY['nav.pool']);
    const tab = page.getByRole('button', { name: 'Feedback' });
    for (const screen of ['Pool', 'Other Networks']) {
      if (screen === 'Other Networks') {
        await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.swap'], exact: true }).click();
        await page.getByRole('button', { name: COPY['move.across'] }).click();
      }
      const pool = screen === 'Pool';
      if (!pool) await page.locator('.move-details > summary').click();
      const note = pool ? page.locator('.pool-notes .info-chip') : page.getByText(COPY['move.separate'], { exact: true });
      const controls = pool
        ? [page.getByRole('link', { name: COPY['pool.sharesLink'] }), page.locator('.pool-card .btn-cta'), page.locator('.pool-overview > summary')]
        : [page.locator('.move-wallets button').first(), page.locator('.move-wallets button').last(), page.locator('.move-card .btn-cta')];
      await expect(note).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(tab).toBeVisible();
      const edge = (await tab.boundingBox())!;
      await note.evaluate((el, y) => {
        const box = el.getBoundingClientRect();
        window.scrollBy({ top: box.top + box.height / 2 - y, behavior: 'instant' });
      }, edge.y);
      // These elements scroll past a fixed tab. Reserve the full focus outline on each control.
      for (const part of [note, ...controls]) {
        await expect(part).toBeVisible();
        const box = (await part.boundingBox())!;
        expect.soft(box.x + box.width + (part === note ? 0 : 4), screen).toBeLessThanOrEqual(edge.x);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (width === 320) await info.attach(screen, { body: await page.screenshot(), contentType: 'image/png' });
    }
  });
}

// Issue #346: at 320 px with doubled text the tab covered the last 12 px of the
// footer links, part of the Other Networks mode button and the right edge of
// Activity's Export and Import. Each control is scrolled to the tab's height
// where the page allows it. The tab must cover none of it, and the control and
// its focus outline must end left of the tab, so no scroll position hides it.
async function expectClearOfTab(tab: Locator, part: Locator, label: string) {
  await expect(part, label).toBeVisible();
  const edge = (await tab.boundingBox())!;
  await part.evaluate((el, y) => {
    const box = el.getBoundingClientRect();
    window.scrollBy({ top: box.top + box.height / 2 - y, behavior: 'instant' });
  }, edge.y + edge.height / 2);
  const box = (await part.boundingBox())!;
  const overlaps = box.x < edge.x + edge.width && box.x + box.width > edge.x && box.y < edge.y + edge.height && box.y + box.height > edge.y;
  expect.soft(overlaps, `${label} is under the Feedback tab`).toBe(false);
  expect.soft(box.x + box.width + 4, `${label} and its focus outline end left of the tab`).toBeLessThanOrEqual(edge.x);
}

for (const height of [568, 900]) {
  test(`at 320x${height} with doubled text the Feedback tab covers no footer link, Swap mode button, Export or Import`, async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height });
    await enlarge(page, 2, false, true);
    await open(page, '/', COPY['nav.swap']);
    await page.evaluate(() => document.fonts.ready);
    const tab = page.getByRole('button', { name: 'Feedback' });
    await expect(tab).toBeVisible();
    const modes = page.getByRole('group', { name: COPY['move.mode'] });
    await expectClearOfTab(tab, modes.getByRole('button', { name: COPY['move.local'] }), 'On Polkadex');
    await expectClearOfTab(tab, modes.getByRole('button', { name: COPY['move.across'] }), 'Other Networks');
    const links = await page.getByRole('contentinfo').getByRole('link').all();
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const link of links) await expectClearOfTab(tab, link, `footer link "${(await link.textContent())?.trim()}"`);
    await info.attach('swap-footer', { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('navigation', { name: COPY['nav.main'] }).getByRole('link', { name: COPY['nav.activity'], exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: COPY['nav.activity'] })).toBeVisible();
    await expectClearOfTab(tab, page.getByRole('button', { name: COPY['activity.export'] }), 'Export');
    await expectClearOfTab(tab, page.locator('label.file', { hasText: COPY['activity.import'] }), 'Import');
    await info.attach('activity', { body: await page.screenshot(), contentType: 'image/png' });
    // The tab itself stays whole, labelled, violet and reachable from the keyboard.
    const b = (await tab.boundingBox())!;
    expect(Math.round(b.x + b.width)).toBe(320);
    expect(b.y + b.height).toBeLessThanOrEqual(height);
    await expect(tab).toHaveCSS('background-color', 'rgb(103, 69, 210)');
    await tab.focus();
    await expect(tab).toBeFocused();
  });
}
