// The release build of each network (vite build, then postbuild, as `npm run build`) makes one share page per
// tab from index.html and ships that network's preview images only (issue #187, DECISIONS 285 and 289). The pages
// are read back here exactly as a link-preview crawler reads them: the static head, nothing from the app.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCsp } from '../../src/config/csp.ts';
import { MAINNET, TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { COPY } from '../../src/copy/en.ts';
import { buildManifest, readTree, readWorkerSources } from '../../scripts/release/lib/manifest.ts';
import { NO_CACHE, parseHeadersFile } from '../../scripts/release/lib/headers.ts';
import { DRAWN } from '../helpers/ogImages.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// The design-reviewed images (cto-team design/polkapool-og/out, issue #187): copied, never edited. Their sha256
// values are pinned with the text each one shows in test/helpers/ogImages.ts (DECISIONS 289).
const hashes = (folder: 'testnet' | 'mainnet') => Object.fromEntries(Object.entries(DRAWN[folder]).map(([tab, d]) => [tab, d.sha256]));
const DESIGN_SHA256: Record<'testnet' | 'mainnet', Record<string, string>> = { mainnet: hashes('mainnet'), testnet: hashes('testnet') };

const T = 'Polkapool (test network)';
const ALT = (page: string, picture: string, line: string, testnet: boolean) => `Polkapool ${page} card with ${picture}, and the line: ${line}${testnet ? ' It carries the Test network badge.' : ''}`;
// A page description: on testnet it ends with the test network sentence (review of #199, DECISIONS 289).
const DESC = (line: string, testnet: boolean) => `${line}${testnet ? ' Test network: tokens have no value.' : ''}`;
interface Want { file: string; title: string; description: string; url: string; image: string; alt: string }
function expected(net: Readonly<PolkadexNetworkConfig>): Want[] {
  const tn = net.isTestnet, site = net.siteUrl, usdt = tn ? 'tUSDT' : 'USDT', app = tn ? T : 'Polkapool';
  const pair = (line: string) => DESC(`${line} The pool pairs PDEX with ${usdt}.`, tn);
  const swapAlt = ALT('Swap', `a PDEX to ${usdt} swap`, 'Exchange tokens straight from your wallet.', tn);
  const pages: Want[] = [
    { file: 'index.html', title: app, description: DESC(`Swap PDEX and ${usdt} on the Polkadex network pool, from your own wallet.`, tn), url: site, image: `${site}og/swap.png`, alt: swapAlt },
    { file: 'swap.html', title: `Swap | ${app}`, description: pair('Exchange tokens straight from your wallet.'), url: `${site}swap`, image: `${site}og/swap.png`, alt: swapAlt },
    { file: 'pool.html', title: `Pool | ${app}`, description: pair('Add tokens, manage your share, or withdraw to your wallet.'), url: `${site}pool`, image: `${site}og/pool.png`,
      alt: ALT('Pool', `the PDEX and ${usdt} pool and its share bar`, 'Add tokens, manage your share, or withdraw to your wallet.', tn) },
    { file: 'activity.html', title: `Activity | ${app}`, description: pair('Your swaps, pool changes and moves, saved in this browser.'), url: `${site}activity`, image: `${site}og/activity.png`,
      alt: ALT('Activity', 'a list of swaps and pool changes', 'Your swaps, pool changes and moves, saved in this browser.', tn) },
    { file: 'status.html', title: `Status | ${app}`, description: pair('New swaps, price checks and moves across networks.'), url: `${site}status`, image: `${site}og/status.png`,
      alt: ALT('Status', 'the Connection, Price checks, New swaps and Pool rows', 'New swaps, price checks and moves across networks.', tn) },
    { file: 'help.html', title: `Help | ${app}`, description: pair(COPY['help.realApp']), url: `${site}help`, image: `${site}og/help.png`,
      alt: ALT('Help', 'a question mark over a list of help topics', COPY['help.realApp'], tn) },
  ];
  if (tn) pages.push({ file: 'faucet.html', title: `Get test tokens | ${app}`, description: DESC('Request test PDEX and tUSDT together for your Polkadex test wallet.', tn), url: `${site}faucet`, image: `${site}og/faucet.png`,
    alt: ALT('Get test tokens', 'a drop over the PDEX and tUSDT tokens', 'Request test PDEX and tUSDT together for your Polkadex test wallet.', tn) });
  return pages;
}

function build(network: string): string {
  const dir = mkdtempSync(join(tmpdir(), `polkapool-share-${network}-`));
  made.push(dir);
  const dist = join(dir, 'dist');
  const env = { ...process.env, NETWORK: network, VITE_POLKADEX_RPC_URL: '', DIST_DIR: dist, NODE_ENV: 'production', APP_COMMIT: 'abcdef012345' };
  const b = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'production', '--outDir', dist, '--emptyOutDir'], { cwd: root, encoding: 'utf8', env, timeout: 180_000 });
  expect(b.status, b.stdout + b.stderr).toBe(0);
  const p = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(root, 'scripts/release/postbuild.mjs')], { cwd: root, encoding: 'utf8', env, timeout: 180_000 });
  expect(p.status, p.stdout + p.stderr).toBe(0);
  return dist;
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
/** The head as a crawler reads it: <title>, canonical, and every meta name or property with its content. */
function head(html: string): Map<string, string> {
  const m = new Map<string, string>();
  m.set('title', unescape(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? ''));
  m.set('canonical', unescape(/<link rel="canonical" href="([^"]*)"/.exec(html)?.[1] ?? ''));
  for (const [, key, value] of html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g)) {
    expect(m.has(key!), `${key} appears twice`).toBe(false);
    m.set(key!, unescape(value!));
  }
  return m;
}
/** Everything except the per-page head values: must be the same on every page of a build. */
const shell = (html: string) => html
  .replace(/<title>[^<]*<\/title>/, '')
  .replace(/<link rel="canonical"[^>]*>/, '')
  .replace(/<meta (?:name="(?:description|twitter:[a-z:]+)"|property="og:[a-z:_]+") content="[^"]*" \/>/g, '');
const metaCsp = (html: string) => unescape(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? '');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe.each([['polkadex-testnet', TESTNET, 'testnet'], ['polkadex', MAINNET, 'mainnet']] as const)('the %s release build', (network, net, folder) => {
  let dist = '';
  beforeAll(() => { dist = build(network); }, 240_000);
  const want = expected(net);
  const tabs = want.slice(1).map((w) => w.file.replace('.html', ''));

  test('has exactly index.html and one share page per tab at the top (no faucet page on mainnet)', () => {
    const pages = readdirSync(dist).filter((f) => f.endsWith('.html')).sort();
    expect(pages).toEqual(want.map((w) => w.file).sort());
    expect(existsSync(join(dist, 'faucet.html'))).toBe(net.isTestnet);
  });

  test.each(want.map((w) => [w.file, w] as const))('%s carries its exact title, description, absolute address and preview image', (file, w) => {
    const h = head(readFileSync(join(dist, file), 'utf8'));
    expect(Object.fromEntries(h)).toEqual({
      'title': w.title,
      'description': w.description,
      'canonical': w.url,
      'referrer': 'no-referrer',
      'viewport': 'width=device-width, initial-scale=1',
      'color-scheme': 'dark',
      'og:type': 'website',
      'og:site_name': 'Polkadex',
      'og:title': w.title,
      'og:description': w.description,
      'og:url': w.url,
      'og:image': w.image,
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': w.alt,
      'twitter:card': 'summary_large_image',
      'twitter:title': w.title,
      'twitter:description': w.description,
      'twitter:image': w.image,
      'twitter:image:alt': w.alt,
    });
    for (const u of [w.url, w.image]) expect(u.startsWith(`https://${new URL(net.siteUrl).host}/`), u).toBe(true);
  });

  test('every page loads the same app bundle and the same CSP as index.html; the CSP is the one the config builds', () => {
    const index = readFileSync(join(dist, 'index.html'), 'utf8');
    expect(index).toMatch(/<script type="module" crossorigin src="\.\/assets\/index-[^"]+\.js"><\/script>/);
    expect(metaCsp(index)).toBe(buildCsp(net));
    for (const w of want) {
      const html = readFileSync(join(dist, w.file), 'utf8');
      expect(shell(html), w.file).toBe(shell(index));
      expect(metaCsp(html), w.file).toBe(buildCsp(net));
      expect(html).not.toMatch(/%[A-Z_]+%/);
      expect(html).not.toMatch(/<script>|<script [^>]*>[^<]/);
    }
  });

  test('ships this network\'s preview images only, as designed (1200 x 630 PNG, bytes unchanged)', () => {
    expect(readdirSync(join(dist, 'og')).sort()).toEqual(tabs.map((t) => `${t}.png`).sort());
    for (const tab of tabs) {
      const bytes = readFileSync(join(dist, 'og', `${tab}.png`));
      expect(sha(bytes), tab).toBe(DESIGN_SHA256[folder][tab]);
      expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
    }
    const other = folder === 'testnet' ? 'mainnet' : 'testnet';
    const otherHashes = new Set(Object.values(DESIGN_SHA256[other]));
    for (const f of readTree(dist)) expect(otherHashes.has(sha(f.bytes)), f.path).toBe(false);
  });

  test('the release manifest lists every share page and image, and filesDigest covers them', () => {
    const m = JSON.parse(readFileSync(join(dist, 'release-manifest.json'), 'utf8'));
    const listed = new Map<string, string>(m.files.map((f: { path: string; sha256: string }) => [f.path, f.sha256]));
    for (const w of want) expect(listed.get(w.file), w.file).toBe(sha(readFileSync(join(dist, w.file))));
    for (const tab of tabs) expect(listed.get(`og/${tab}.png`), tab).toBe(DESIGN_SHA256[folder][tab]);
    const fresh = buildManifest(readTree(dist), { name: m.name, version: m.version, commit: m.commit, network: m.network }, undefined, undefined, readWorkerSources(root));
    expect(m.filesDigest).toBe(fresh.filesDigest);
    // Changing one image byte changes the fingerprint.
    const tree = readTree(dist).map((f) => (f.path === 'og/pool.png' ? { path: f.path, bytes: Uint8Array.from([...f.bytes.subarray(0, 40), 0]) } : f));
    expect(buildManifest(tree, m, undefined, undefined, readWorkerSources(root)).filesDigest).not.toBe(m.filesDigest);
  });

  test('_headers re-checks every share address and image on each visit, and keeps the security headers on all of them', () => {
    const rules = parseHeadersFile(readFileSync(join(dist, '_headers'), 'utf8'));
    for (const tab of tabs) expect(rules.get(`/${tab}`)?.get('cache-control'), tab).toBe(NO_CACHE);
    expect(rules.get('/og/*')?.get('cache-control')).toBe(NO_CACHE);
    expect(rules.has('/faucet')).toBe(net.isTestnet);
    expect(rules.get('/*')?.get('content-security-policy')).toBe(`${buildCsp(net)}; frame-ancestors 'none'`);
  });
});

// The e2e build copies the sources it needs into a temporary app folder; the images must be among them.
test('the e2e variant build copies the preview image sources', () => {
  const src = readFileSync(join(root, 'e2e/support/buildVariant.ts'), 'utf8');
  expect(src).toMatch(/cpSync\(join\(repoRoot, 'og'\), join\(root, 'og'\), \{ recursive: true \}\)/);
  const tmp = mkdtempSync(join(tmpdir(), 'polkapool-og-src-'));
  made.push(tmp);
  mkdirSync(join(tmp, 'og'));
  cpSync(join(root, 'og'), join(tmp, 'og'), { recursive: true });
  expect(readdirSync(join(tmp, 'og')).sort()).toEqual(['mainnet', 'testnet']);
});
