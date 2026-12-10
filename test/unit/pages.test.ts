// Share addresses and link previews (issue #187, DECISIONS 280): src/config/pages.ts and the preview
// images it describes (previews/<network>/<page>.png).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { COPY, t } from '../../src/copy/en.ts';
import { MAINNET, NETWORKS, TESTNET } from '../../src/config/networks.ts';
import { appTitle, escapeAttr, imageText, PAGES, pagesOf, preview, previewTags, routeName, sharePage, shareTarget, type Page } from '../../src/config/pages.ts';

const ROOT = join(__dirname, '..', '..');
const ALL = Object.values(NETWORKS).flatMap((net) => pagesOf(net).map((page) => [net.id, page, net] as const));
const loc = (pathname: string, hash = '', search = '') => ({ pathname, hash, search });

describe('pages and share addresses', () => {
  test('every tab has a share address; the faucet only on testnet, where its tab exists', () => {
    expect(pagesOf(TESTNET)).toEqual(['swap', 'pool', 'activity', 'status', 'help', 'faucet']);
    expect(pagesOf(MAINNET)).toEqual(['swap', 'pool', 'activity', 'status', 'help']);
    expect(Object.values(PAGES).map((p) => p.route)).toEqual(['/', '/pool', '/activity', '/status', '/help', '/faucet']);
  });
  test('the tab title takes its names and the app name from here', () => {
    expect(routeName(TESTNET, '/')).toBe('nav.swap');
    expect(routeName(TESTNET, '/faucet')).toBe('nav.faucet');
    expect(routeName(MAINNET, '/faucet')).toBeNull();
    expect(routeName(TESTNET, '/missing')).toBeNull();
    expect(appTitle(TESTNET)).toBe('Polkapool (test network)');
    expect(appTitle(MAINNET)).toBe('Polkapool');
  });
  test('a share address goes to its hash route in the same folder, keeping the query', () => {
    expect(shareTarget(loc('/pool'), TESTNET)).toBe('/#/pool');
    expect(shareTarget(loc('/swap'), TESTNET)).toBe('/#/');
    expect(shareTarget(loc('/faucet'), TESTNET)).toBe('/#/faucet');
    expect(shareTarget(loc('/help', '#'), MAINNET)).toBe('/#/help');
    expect(shareTarget(loc('/activity', '', '?ref=x'), TESTNET)).toBe('/?ref=x#/activity');
    expect(shareTarget(loc('/ipfs/bafy/status.html'), TESTNET)).toBe('/ipfs/bafy/#/status');
  });
  test('nothing changes for the root, a hash route already given, an unknown address, or the faucet on mainnet', () => {
    for (const [l, net] of [[loc('/'), TESTNET], [loc('/index.html'), TESTNET], [loc('/pool', '#/help'), TESTNET], [loc('/pool/'), TESTNET],
      [loc('/Pool'), TESTNET], [loc('/constructor'), TESTNET], [loc('/faucet'), MAINNET], [loc(''), TESTNET]] as const) {
      expect(shareTarget(l, net), JSON.stringify(l)).toBeNull();
    }
  });
});

describe('link previews', () => {
  test.each(ALL)('%s %s: its own title, description, absolute address and 1200x630 image, as a large card', (id, page, net) => {
    const v = preview(net, page);
    const site = net.siteUrl;
    expect(v.url).toBe(`${site}${page}`);
    expect(v.image).toBe(`${site}previews/${page}.png`);
    expect(v.title).toBe(t('page.title', { page: t(PAGES[page].name), app: appTitle(net) }));
    const tags = previewTags(net, page);
    const properties: Array<[string, string]> = [['og:title', v.title], ['og:description', v.description], ['og:url', v.url], ['og:image', v.image],
      ['og:image:width', '1200'], ['og:image:height', '630'], ['og:image:alt', v.alt], ['og:type', 'website'], ['og:site_name', 'Polkadex']];
    for (const [key, value] of properties) {
      expect(tags, `${id} ${page} ${key}`).toContain(`<meta property="${key}" content="${escapeAttr(value)}" />`);
    }
    const names: Array<[string, string]> = [['description', v.description], ['twitter:card', 'summary_large_image'], ['twitter:title', v.title],
      ['twitter:description', v.description], ['twitter:image', v.image], ['twitter:image:alt', v.alt]];
    for (const [key, value] of names) {
      expect(tags, `${id} ${page} ${key}`).toContain(`<meta name="${key}" content="${escapeAttr(value)}" />`);
    }
    expect(tags).toContain(`<link rel="canonical" href="${v.url}" />`);
    expect(tags.split('\n')).toHaveLength(16);
  });
  test('the root keeps the Swap preview with the root as its address', () => {
    for (const net of [TESTNET, MAINNET]) {
      const root = preview(net, 'swap', true);
      expect(root).toEqual({ ...preview(net, 'swap'), url: net.siteUrl });
      expect(previewTags(net, 'swap', true)).toContain(`<meta property="og:url" content="${net.siteUrl}" />`);
      expect(previewTags(net, 'swap', true)).toContain(`<meta property="og:image" content="${net.siteUrl}previews/swap.png" />`);
    }
  });
  test('testnet says it is the test network and that tokens have no value; mainnet says neither', () => {
    for (const page of pagesOf(TESTNET)) {
      const v = preview(TESTNET, page);
      expect(v.title).toContain('(test network)');
      expect(v.description.endsWith(` ${COPY['network.testnet.banner']}`)).toBe(true);
      if (['swap', 'pool', 'faucet'].includes(page)) expect(v.description).toContain('PDEX and tUSDT');
    }
    for (const page of pagesOf(MAINNET)) {
      const v = preview(MAINNET, page);
      expect(`${v.title} ${v.description}`).not.toMatch(/\btest\b|no value|tUSDT/i);
    }
    expect(preview(MAINNET, 'pool').description).toContain('PDEX and USDT');
  });
  test('the copy says you, never we, our, us or team, and names no number, price or amount', () => {
    for (const [, page, net] of ALL) {
      const v = preview(net, page);
      for (const s of [v.title, v.description]) {
        expect(s).not.toMatch(/\b(we|our|us|team)\b/i);
        expect(s).not.toMatch(/[0-9$%]/);
      }
    }
  });
  test('attribute values are escaped', () => {
    expect(escapeAttr('a "b" <c> & d')).toBe('a &quot;b&quot; &lt;c&gt; &amp; d');
  });
});

describe('share pages', () => {
  const index = (net = TESTNET) => `<!doctype html>\n<html><head>\n    <title>x</title>\n    ${previewTags(net, 'swap', true)}\n    <script type="module" src="./assets/index-abc.js"></script>\n</head></html>\n`;
  test('a share page is index.html with only the preview tags changed', () => {
    for (const page of pagesOf(TESTNET)) {
      const html = sharePage(index(), TESTNET, page);
      expect(html.replace(previewTags(TESTNET, page), '<TAGS>')).toBe(index().replace(previewTags(TESTNET, 'swap', true), '<TAGS>'));
    }
    expect(sharePage(index(MAINNET), MAINNET, 'pool')).toContain(`<meta property="og:url" content="${MAINNET.siteUrl}pool" />`);
  });
  test('refuses an index.html without the root preview tags, or with them twice', () => {
    expect(() => sharePage('<html></html>', TESTNET, 'pool')).toThrow(/index.html does not hold the root link-preview tags exactly once/);
    expect(() => sharePage(index() + index(), TESTNET, 'pool')).toThrow(/exactly once/);
    expect(() => sharePage(index(MAINNET), TESTNET, 'pool')).toThrow(/exactly once/);
  });
});

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** Size and tEXt of a PNG file. */
function png(file: string) {
  const b = readFileSync(file);
  expect(b.subarray(0, 8).equals(PNG), `${file} is not a PNG`).toBe(true);
  const chunks: Record<string, Buffer> = {};
  for (let o = 8; o < b.length; o += 12 + b.readUInt32BE(o)) chunks[b.toString('latin1', o + 4, o + 8)] = b.subarray(o + 8, o + 8 + b.readUInt32BE(o));
  return { width: chunks.IHDR!.readUInt32BE(0), height: chunks.IHDR!.readUInt32BE(4), size: b.length, text: chunks.tEXt?.toString('latin1') ?? '' };
}

describe('preview images', () => {
  test.each(ALL)('%s %s: a 1200x630 PNG under 300 KB that shows the current copy', (id, page: Page, net) => {
    const file = join(ROOT, 'previews', id, `${page}.png`);
    expect(existsSync(file), `${file} is missing: draw the images with npm run previews`).toBe(true);
    const i = png(file);
    expect([i.width, i.height]).toEqual([1200, 630]);
    expect(i.size).toBeLessThan(300 * 1024);
    expect(i.text.startsWith('Description\0'), `${file} has no tEXt Description`).toBe(true);
    expect(JSON.parse(i.text.slice('Description\0'.length)), `${file} shows other text than the copy: draw the images again with npm run previews`).toEqual(imageText(net, page));
  });
  test('each network folder holds exactly its pages, nothing stale', () => {
    expect(readdirSync(join(ROOT, 'previews')).sort()).toEqual(Object.keys(NETWORKS).sort());
    for (const net of Object.values(NETWORKS)) expect(readdirSync(join(ROOT, 'previews', net.id)).sort()).toEqual(pagesOf(net).map((p) => `${p}.png`).sort());
  });
  test('the image text: the test network line on testnet only, the app, the tab, the text and the share address', () => {
    expect(imageText(TESTNET, 'pool')).toEqual({ banner: COPY['network.testnet.banner'], app: 'Polkapool', name: 'Pool', text: preview(TESTNET, 'pool').text, address: 'swap-testnet.polkadex.ee/pool' });
    expect(imageText(MAINNET, 'swap')).toEqual({ banner: null, app: 'Polkapool', name: 'Swap', text: preview(MAINNET, 'swap').text, address: 'swap.polkadex.ee/swap' });
  });
});
