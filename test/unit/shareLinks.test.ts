// Share addresses for the tabs with link previews (issue #187, DECISIONS 285). Link-preview crawlers drop the
// fragment of /#/pool, so each tab has a static page at /pool (made by the build from index.html) with its own
// title, description and preview image; opening it loads the same app, which replaces the URL with /#/pool.
import { describe, expect, test, vi } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { COPY } from '../../src/copy/en.ts';
import { headerRules, NO_CACHE } from '../../scripts/release/lib/headers.ts';
import {
  escapeAttr, ogImageSource, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, renderPage, shareFiles, sharePage, sharePages, shareRedirect, shareTabs,
} from '../../src/ui/shareLinks.ts';

const TESTNET_TITLE = 'Polkapool (test network)';
const ALT_TAIL = ' It carries the Test network badge.';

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
    expect(COPY['shell.faucet']).toBe(COPY_187.faucet[0]);
    expect(COPY['faucet.intro'].startsWith(`${COPY_187.faucet[1]} `)).toBe(true);
  });
});

describe('page values, per network', () => {
  test.each(['swap', 'pool', 'activity', 'status', 'help'] as const)('mainnet %s', (tab) => {
    const [page, description] = COPY_187[tab];
    expect(sharePage(MAINNET, tab)).toEqual({
      file: `${tab}.html`, path: `/${tab}`,
      title: `${page} | Polkapool`, description,
      url: `https://swap.polkadex.ee/${tab}`,
      image: `https://swap.polkadex.ee/og/${tab}.png`,
      imageAlt: `Polkapool ${page} card with ${PICTURE('USDT')[tab]}, and the line: ${description}`,
    });
  });
  test.each(['swap', 'pool', 'activity', 'status', 'help', 'faucet'] as const)('testnet %s says test network in the title as today, and in the image text', (tab) => {
    const [page, description] = COPY_187[tab];
    expect(sharePage(TESTNET, tab)).toEqual({
      file: `${tab}.html`, path: `/${tab}`,
      title: `${page} | ${TESTNET_TITLE}`, description,
      url: `https://swap-testnet.polkadex.ee/${tab}`,
      image: `https://swap-testnet.polkadex.ee/og/${tab}.png`,
      imageAlt: `Polkapool ${page} card with ${PICTURE('tUSDT')[tab]}, and the line: ${description}${ALT_TAIL}`,
    });
  });
  test('the root page keeps its own title and description and shows the Swap image', () => {
    expect(sharePage(MAINNET, null)).toEqual({
      file: 'index.html', path: '/', title: 'Polkapool', description: COPY['app.description'],
      url: 'https://swap.polkadex.ee/', image: 'https://swap.polkadex.ee/og/swap.png', imageAlt: sharePage(MAINNET, 'swap').imageAlt,
    });
    expect(sharePage(TESTNET, null)).toEqual({
      file: 'index.html', path: '/', title: TESTNET_TITLE, description: COPY['app.description'],
      url: 'https://swap-testnet.polkadex.ee/', image: 'https://swap-testnet.polkadex.ee/og/swap.png', imageAlt: sharePage(TESTNET, 'swap').imageAlt,
    });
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
      expect(p.description).toBe(ONE);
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
    expect(shareRedirect(TESTNET, pathname, hash)).toBe(to);
  });
  test.each([
    ['/', ''], ['/', '#/pool'], ['/pool', '#/activity'], ['/pool', '#/'], ['/nope', ''], ['/pool/', ''], ['/POOL', ''],
    ['/pool.html', ''], ['/index.html', ''], ['/og/pool.png', ''], ['/ipfs/bafy/pool', ''], ['//pool', ''],
  ])('testnet %s with hash %j is left alone', (pathname, hash) => {
    expect(shareRedirect(TESTNET, pathname, hash)).toBeNull();
  });
  test('mainnet has no faucet share address; its other tabs redirect', () => {
    expect(shareRedirect(MAINNET, '/faucet', '')).toBeNull();
    expect(shareRedirect(MAINNET, '/pool', '')).toBe('/#/pool');
  });
  test('the root path is decided without reading the hash (a stubbed location may have none)', () => {
    expect(shareRedirect(TESTNET, '/', undefined as unknown as string)).toBeNull();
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
