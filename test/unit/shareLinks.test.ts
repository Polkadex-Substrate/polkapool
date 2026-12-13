// Share addresses for the tabs with link previews (issue #187, DECISIONS 285 and 289). Link-preview crawlers drop
// the fragment of /#/pool, so each tab has a static page at /pool (made by the build from index.html) with its own
// title, description and preview image; opening it loads the same app, which replaces the URL with /#/pool.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { headerRules, NO_CACHE } from '../../scripts/release/lib/headers.ts';
import {
  escapeAttr, headBlock, imageText, ogImageSource, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, pagesFromIndex, renderPage, shareFiles, sharePage, sharePages,
  shareRedirect, shareTabs,
} from '../../src/ui/shareLinks.ts';

const TESTNET_TITLE = 'Polkapool (test network)';
const ALT_TAIL = ' It carries the Test network badge.';
// Every testnet page description ends with this (review of #199, DECISIONS 289); the image line and alt do not.
const TESTNET_TAIL = ' Test network: tokens have no value.';

// The CEO's wording (issue #187), exactly.
const COPY_187 = {
  swap: ['Swap', 'Exchange tokens straight from your wallet.'],
  pool: ['Pool', 'Add tokens, manage your share, or withdraw to your wallet.'],
  activity: ['Activity', 'Your swaps, pool changes and moves, saved in this browser.'],
  status: ['Status', 'New swaps, price checks and moves across networks.'],
  help: ['Help', 'The real app lives at one address only. Check the address bar before you approve anything.'],
  faucet: ['Get test tokens', 'Request test PDEX and tUSDT together for your Polkadex test wallet.'],
} as const;

const PICTURE = (usdt: string) => ({
  swap: `a PDEX to ${usdt} swap`,
  pool: `the PDEX and ${usdt} pool and its share bar`,
  activity: 'a list of swaps and pool changes',
  status: 'the Connection, Price checks, New swaps and Pool rows',
  help: 'a question mark over a list of help topics',
  faucet: `a drop over the PDEX and ${usdt} tokens`,
});

describe('the tabs with a share address', () => {
  test('testnet: swap, pool, activity, status, help and faucet; mainnet has no faucet', () => {
    expect(shareTabs(TESTNET)).toEqual(['swap', 'pool', 'activity', 'status', 'help', 'faucet']);
    expect(shareTabs(MAINNET)).toEqual(['swap', 'pool', 'activity', 'status', 'help']);
  });
  test('the copy the CEO chose is the app copy where it says so', () => {
    expect(COPY['swap.subtitle']).toBe(COPY_187.swap[1]);
    expect(COPY['pool.intro']).toBe(COPY_187.pool[1]);
    expect(COPY['help.realApp']).toBe(COPY_187.help[1]);
    expect(COPY['nav.faucet']).toBe(COPY_187.faucet[0]);
    expect(t('faucet.intro', { usdt: 'tUSDT' }).startsWith(`${COPY_187.faucet[1]} `)).toBe(true);
  });
});

describe('page values, per network', () => {
  test.each(['swap', 'pool', 'activity', 'status', 'help'] as const)('mainnet %s', (tab) => {
    const [page, description] = COPY_187[tab];
    expect(sharePage(MAINNET, tab)).toEqual({
      file: `${tab}.html`, path: `/${tab}`,
      title: `${page} | Polkapool`, description: `${description} The pool pairs PDEX with USDT.`,
      url: `https://swap.polkadex.ee/${tab}`,
      image: `https://swap.polkadex.ee/og/${tab}.png`,
      imageAlt: `Polkapool ${page} card with ${PICTURE('USDT')[tab]}, and the line: ${description}`,
    });
  });
  test.each(['swap', 'pool', 'activity', 'status', 'help', 'faucet'] as const)('testnet %s says test network in the title as today, the tokens have no value at the end of the description, and the badge in the image text', (tab) => {
    const [page, line] = COPY_187[tab];
    expect(sharePage(TESTNET, tab)).toEqual({
      file: `${tab}.html`, path: `/${tab}`,
      title: `${page} | ${TESTNET_TITLE}`, description: `${line}${tab === 'faucet' ? '' : ' The pool pairs PDEX with tUSDT.'}${TESTNET_TAIL}`,
      url: `https://swap-testnet.polkadex.ee/${tab}`,
      image: `https://swap-testnet.polkadex.ee/og/${tab}.png`,
      imageAlt: `Polkapool ${page} card with ${PICTURE('tUSDT')[tab]}, and the line: ${line}${ALT_TAIL}`,
    });
  });
  test('the root page keeps its own title and description (on testnet with the test network sentence) and shows the Swap image', () => {
    expect(sharePage(MAINNET, null)).toEqual({
      file: 'index.html', path: '/', title: 'Polkapool', description: 'Swap PDEX and USDT on the Polkadex network pool, from your own wallet.',
      url: 'https://swap.polkadex.ee/', image: 'https://swap.polkadex.ee/og/swap.png', imageAlt: sharePage(MAINNET, 'swap').imageAlt,
    });
    expect(sharePage(TESTNET, null)).toEqual({
      file: 'index.html', path: '/', title: TESTNET_TITLE, description: `Swap PDEX and tUSDT on the Polkadex network pool, from your own wallet.${TESTNET_TAIL}`,
      url: 'https://swap-testnet.polkadex.ee/', image: 'https://swap-testnet.polkadex.ee/og/swap.png', imageAlt: sharePage(TESTNET, 'swap').imageAlt,
    });
  });
  test('every description uses the configured symbol, including the root and faucet', () => {
    const assets = { ...TESTNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'demoUSD' } };
    for (const page of sharePages({ ...TESTNET, assets })) {
      expect(page.description, page.file).toContain('demoUSD');
      expect(page.description, page.file).not.toContain('USDT');
    }
  });
  test('the testnet sentence is the one the app shows on testnet, word for word', () => {
    expect(` ${COPY['network.testnet.banner']}`).toBe(TESTNET_TAIL);
    for (const p of sharePages(TESTNET)) expect(p.description.endsWith(TESTNET_TAIL), p.file).toBe(true);
    for (const p of sharePages(MAINNET)) expect(p.description, p.file).not.toContain('Test network');
  });
  test('every page of a network, root first; every URL is absolute https on the network site', () => {
    expect(sharePages(MAINNET).map((p) => p.file)).toEqual(['index.html', 'swap.html', 'pool.html', 'activity.html', 'status.html', 'help.html']);
    expect(sharePages(TESTNET).map((p) => p.file)).toEqual(['index.html', 'swap.html', 'pool.html', 'activity.html', 'status.html', 'help.html', 'faucet.html']);
    for (const net of [MAINNET, TESTNET]) {
      for (const p of sharePages(net)) {
        expect(p.url.startsWith(net.siteUrl), p.url).toBe(true);
        expect(p.image.startsWith(`${net.siteUrl}og/`), p.image).toBe(true);
        expect(new URL(p.image).protocol).toBe('https:');
      }
    }
    expect([OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT]).toEqual([1200, 630]);
  });
  test('a network without USDT configured still names USDT in the image text', () => {
    expect(sharePage({ ...TESTNET, assets: { ...TESTNET.assets, USDT: null } }, 'pool').imageAlt).toContain('the PDEX and USDT pool');
  });
  test('a faucet introduction of one sentence (no ". ") is the whole description and image line, never empty (review of #187)', async () => {
    const ONE = 'Request test PDEX and tUSDT together for your Polkadex test wallet.';
    vi.resetModules();
    vi.doMock('../../src/copy/en.ts', async (original) => {
      const m = await original<typeof import('../../src/copy/en.ts')>();
      return { ...m, t: (key: Parameters<typeof m.t>[0], vars?: Parameters<typeof m.t>[1]) => (key === 'faucet.intro' ? ONE : m.t(key, vars)) };
    });
    try {
      const { sharePage: page } = await import('../../src/ui/shareLinks.ts');
      const p = page(TESTNET, 'faucet');
      expect(p.description).toBe(`${ONE}${TESTNET_TAIL}`);
      expect(p.imageAlt).toContain(`and the line: ${ONE}${ALT_TAIL}`);
    } finally { vi.doUnmock('../../src/copy/en.ts'); vi.resetModules(); }
  });
  test('the image of a tab comes from that network\'s folder', () => {
    expect(ogImageSource(TESTNET, 'faucet')).toBe('og/testnet/faucet.png');
    expect(ogImageSource(MAINNET, 'pool')).toBe('og/mainnet/pool.png');
  });
});

describe('the start-up redirect from a share address to the hash route', () => {
  test.each([
    ['/pool', '', '/#/pool'], ['/activity', '', '/#/activity'], ['/status', '', '/#/status'], ['/help', '', '/#/help'],
    ['/swap', '', '/#/'], ['/faucet', '', '/#/faucet'], ['/pool', '#', '/#/pool'], ['/pool', '#main-content', '/#/pool'],
  ])('testnet %s with hash %j becomes %s', (pathname, hash, to) => {
    expect(shareRedirect(TESTNET, pathname, '', hash)).toBe(to);
  });
  test.each([undefined, '', '/evil', '//host', 'ref=x', 'ref=?x'])('drops a missing or malformed query %j on both share routes', (search) => {
    expect(shareRedirect(TESTNET, '/pool', search, '')).toBe('/#/pool');
    expect(shareRedirect(TESTNET, '/swap', search, '')).toBe('/#/');
  });
  // Review of #199 (DECISIONS 289): a tag on a shared link survives the move to the hash route.
  test.each([
    ['/pool', '?ref=x', '', '/?ref=x#/pool'], ['/swap', '?utm_source=chat&x=1', '', '/?utm_source=chat&x=1#/'],
    ['/faucet', '?a=%2F%2Fevil.example', '#main-content', '/?a=%2F%2Fevil.example#/faucet'], ['/help', '?//evil.example/x', '', '/?//evil.example/x#/help'],
  ])('testnet %s with query %j and hash %j keeps the query in front of the hash route: %s', (pathname, search, hash, to) => {
    expect(shareRedirect(TESTNET, pathname, search, hash)).toBe(to);
    expect(to.startsWith('/?')).toBe(true);
  });
  test.each([
    ['/', ''], ['/', '#/pool'], ['/pool', '#/activity'], ['/pool', '#/'], ['/nope', ''], ['/pool/', ''], ['/POOL', ''],
    ['/pool.html', ''], ['/index.html', ''], ['/og/pool.png', ''], ['/ipfs/bafy/pool', ''], ['//pool', ''],
    ['//evil.example/pool', ''], ['/evil.example/pool', ''], ['/x/pool', ''],
  ])('testnet %s with hash %j is left alone (the path must be exactly a share address)', (pathname, hash) => {
    expect(shareRedirect(TESTNET, pathname, '', hash)).toBeNull();
    expect(shareRedirect(TESTNET, pathname, '?ref=x', hash)).toBeNull();
  });
  test('mainnet has no faucet share address; its other tabs redirect', () => {
    expect(shareRedirect(MAINNET, '/faucet', '', '')).toBeNull();
    expect(shareRedirect(MAINNET, '/pool', '', '')).toBe('/#/pool');
    expect(shareRedirect(MAINNET, '/pool', '?ref=x', '')).toBe('/?ref=x#/pool');
  });
  test('the root path is decided without reading the query or the hash (a stubbed location may have neither)', () => {
    expect(shareRedirect(TESTNET, '/', undefined, undefined as unknown as string)).toBeNull();
  });
});

describe('what each preview image shows (review of #199, DECISIONS 289)', () => {
  test('testnet: the app name, the Test network badge, the tab\'s name and line, the testnet host and the picture', () => {
    expect(imageText(TESTNET, 'pool')).toEqual({
      app: 'Polkapool', badge: 'Test network', name: 'Pool', line: COPY_187.pool[1], host: 'swap-testnet.polkadex.ee', picture: PICTURE('tUSDT').pool,
    });
    expect(imageText(TESTNET, 'faucet')).toEqual({
      app: 'Polkapool', badge: 'Test network', name: COPY_187.faucet[0], line: COPY_187.faucet[1], host: 'swap-testnet.polkadex.ee', picture: PICTURE('tUSDT').faucet,
    });
  });
  test('mainnet: no badge, the mainnet host, and USDT in the picture', () => {
    expect(imageText(MAINNET, 'swap')).toEqual({
      app: 'Polkapool', badge: null, name: 'Swap', line: COPY_187.swap[1], host: 'swap.polkadex.ee', picture: PICTURE('USDT').swap,
    });
  });
  test('the image alt text says the same: the name, the picture and the line, and the badge on testnet', () => {
    for (const net of [TESTNET, MAINNET]) {
      for (const tab of shareTabs(net)) {
        const shown = imageText(net, tab);
        const alt = `Polkapool ${shown.name} card with ${shown.picture}, and the line: ${shown.line}`;
        expect(sharePage(net, tab).imageAlt).toBe(shown.badge === null ? alt : `${alt} It carries the ${shown.badge} badge.`);
      }
    }
  });
});

// Review of #199 (DECISIONS 289): release-files makes every page again from dist/index.html and the template, so a
// share page that differs from index.html in anything but its own head values fails the release.
describe('the pages of a build, made again from index.html', () => {
  const INDEX_TEMPLATE = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  let block = '';
  let template = '';
  beforeAll(() => {
    block = headBlock(INDEX_TEMPLATE);
    // What Vite writes before the pages are rendered: the CSP filled and the bundle in place of the source entry.
    template = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;" />${block}<script type="module" crossorigin src="./assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`;
  });
  test('the block of the template that renderPage fills runs from the title tag to the last tag with a placeholder', () => {
    expect(block.startsWith('<title>%TITLE%</title>')).toBe(true);
    expect(block.endsWith('<meta name="twitter:image:alt" content="%OG_IMAGE_ALT%" />')).toBe(true);
    expect(INDEX_TEMPLATE.split(block)).toHaveLength(2);
    expect(INDEX_TEMPLATE.replace(block, '')).not.toMatch(/%(TITLE|DESCRIPTION|PAGE_URL|OG_IMAGE|OG_IMAGE_ALT)%/);
    expect(() => headBlock('<html><head><title>x</title></head></html>')).toThrow('index.html has no page placeholders');
  });
  test.each([['testnet', TESTNET], ['mainnet', MAINNET]] as const)('%s: each page is the template with its own values, made from index.html alone', (_name, net) => {
    const made = pagesFromIndex(renderPage(template, sharePage(net, null)), INDEX_TEMPLATE, net);
    expect(made.map((p) => p.file)).toEqual(sharePages(net).map((p) => p.file));
    for (const p of sharePages(net)) expect(made.find((m) => m.file === p.file)?.html, p.file).toBe(renderPage(template, p));
  });
  test('refuses an index.html that does not hold the root page\'s head values exactly once, naming the reason', () => {
    const why = 'index.html does not hold the head values of the root page exactly once';
    expect(() => pagesFromIndex(renderPage(template, sharePage(TESTNET, 'pool')), INDEX_TEMPLATE, TESTNET)).toThrow(why);
    expect(() => pagesFromIndex(renderPage(template, sharePage(TESTNET, null)), INDEX_TEMPLATE, MAINNET)).toThrow(why);
    const twice = renderPage(`${template}${block}`, sharePage(TESTNET, null));
    expect(() => pagesFromIndex(twice, INDEX_TEMPLATE, TESTNET)).toThrow(why);
  });
});

describe('rendering a page from the index.html template', () => {
  const TEMPLATE = '<title>%TITLE%</title><meta content="%DESCRIPTION%"><a href="%PAGE_URL%"></a><i src="%OG_IMAGE%" alt="%OG_IMAGE_ALT%"></i><b>%TITLE%</b>';
  test('fills every placeholder, every time it appears, escaped for an attribute', () => {
    const page = { ...sharePage(TESTNET, 'pool'), title: 'A "B" & <C>' };
    expect(renderPage(TEMPLATE, page)).toBe(`<title>A &quot;B&quot; &amp; &lt;C&gt;</title><meta content="${page.description}"><a href="https://swap-testnet.polkadex.ee/pool"></a><i src="https://swap-testnet.polkadex.ee/og/pool.png" alt="${page.imageAlt}"></i><b>A &quot;B&quot; &amp; &lt;C&gt;</b>`);
    expect(escapeAttr('"&<>')).toBe('&quot;&amp;&lt;&gt;');
  });
  test('refuses a template without one of the placeholders, naming it', () => {
    expect(() => renderPage(TEMPLATE.replace('%OG_IMAGE_ALT%', ''), sharePage(TESTNET, 'pool'))).toThrow('index.html has no %OG_IMAGE_ALT% placeholder');
  });
  test('refuses a placeholder left over after rendering, naming it', () => {
    expect(() => renderPage(`${TEMPLATE}%CSP%`, sharePage(TESTNET, 'pool'))).toThrow('index.html still has %CSP% after rendering pool.html');
  });
});

describe('the files a build adds', () => {
  const TEMPLATE = '<title>%TITLE%</title>%DESCRIPTION%%PAGE_URL%%OG_IMAGE%%OG_IMAGE_ALT%';
  test('mainnet: index.html rendered for the root, one page per tab, and only the mainnet images under og/', () => {
    const read = vi.fn((path: string) => new TextEncoder().encode(path));
    const files = shareFiles(TEMPLATE, MAINNET, read);
    expect(files.map((f) => f.fileName)).toEqual([
      'index.html', 'swap.html', 'pool.html', 'activity.html', 'status.html', 'help.html',
      'og/swap.png', 'og/pool.png', 'og/activity.png', 'og/status.png', 'og/help.png',
    ]);
    expect(read.mock.calls.map(([p]) => p)).toEqual(['og/mainnet/swap.png', 'og/mainnet/pool.png', 'og/mainnet/activity.png', 'og/mainnet/status.png', 'og/mainnet/help.png']);
    expect(files[0]!.source).toBe(renderPage(TEMPLATE, sharePage(MAINNET, null)));
    expect(files[2]!.source).toBe(renderPage(TEMPLATE, sharePage(MAINNET, 'pool')));
    expect(new TextDecoder().decode(files[7]!.source as Uint8Array)).toBe('og/mainnet/pool.png');
  });
  test('testnet adds the faucet page and image, from the testnet folder', () => {
    const files = shareFiles(TEMPLATE, TESTNET, (path) => new TextEncoder().encode(path));
    expect(files.map((f) => f.fileName).filter((f) => f.includes('faucet'))).toEqual(['faucet.html', 'og/faucet.png']);
    expect(files.filter((f) => f.fileName.startsWith('og/')).map((f) => new TextDecoder().decode(f.source as Uint8Array))).toEqual(
      ['og/testnet/swap.png', 'og/testnet/pool.png', 'og/testnet/activity.png', 'og/testnet/status.png', 'og/testnet/help.png', 'og/testnet/faucet.png'],
    );
  });
});

describe('_headers for the share pages and images', () => {
  test('each share address and the images are re-checked on every visit (no-cache); mainnet has no /faucet rule', () => {
    const rules = (net: typeof TESTNET) => new Map(headerRules(net).map(([p, h]) => [p, new Map(h)]));
    for (const net of [TESTNET, MAINNET]) {
      const r = rules(net);
      for (const tab of shareTabs(net)) expect(r.get(`/${tab}`)?.get('Cache-Control'), tab).toBe(NO_CACHE);
      expect(r.get('/og/*')?.get('Cache-Control')).toBe(NO_CACHE);
    }
    expect(rules(MAINNET).has('/faucet')).toBe(false);
  });
});
