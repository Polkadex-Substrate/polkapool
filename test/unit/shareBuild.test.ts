// The release build of each network (vite build, then postbuild, as `npm run build`) makes one share page per
// tab from index.html and ships that network's preview images only (issue #187, DECISIONS 280). The pages are
// read back here exactly as a link-preview crawler reads them: the static head, nothing from the app.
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

const root = fileURLToPath(new URL('../..', import.meta.url));
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// The design-reviewed images (cto-team design/polkapool-og/out, issue #187): copied, never edited.
const DESIGN_SHA256: Record<'testnet' | 'mainnet', Record<string, string>> = {
  mainnet: {
    activity: 'a9bb6ee03a28007ba1583351820d85712bbadf94e55a26ce6a6c383eb7f8720e',
    help: '5660aa718879933b1b73f5326a8431ea154520a24b49149120b1c275cf10dbb8',
    pool: 'd0b0e8bf8c5c42c21024d968d7e86288cce495a44ac30fe1a4566c79c7a5d6cf',
    status: '695c1e74c13039f88a08b8df8fb306869377ac2b273e3c2508a69b5cc2b00f52',
    swap: '729ae3076a09e7d2544471230bd4719d4366bc1ca86ed5d5b1680d581020ecec',
  },
  testnet: {
    activity: 'fd247c568c18305e1e4c59b9eb73b0746383f733607cf94eead6b063bfebb70d',
    faucet: 'e64927359af7ab30538f69eca6402237ba5c4568dd5fcc8205e1fc4b4706c396',
    help: 'ea993ce2946636363c9f093ea1516371a6703dea0be98db5c91fd7fa1f268a2b',
    pool: '61fca45bae0f305d8cedb4968ca6316c3c9e8eb8d3ca588fc0cdeb9ad806e554',
    status: 'e5e1686b61036a6a773934dead801dbf9f0f87be61e82cee007aecee5baa54de',
    swap: '1a91cb3ec6951dd60d3c30f527ca70cfd49628bd5922fe7b7f37bdb8532561b6',
  },
};

const T = 'Polkapool (test network)';
const ALT = (page: string, picture: string, line: string, testnet: boolean) => `Polkapool ${page} card with ${picture}, and the line: ${line}${testnet ? ' It carries the Test network badge.' : ''}`;
interface Want { file: string; title: string; description: string; url: string; image: string; alt: string }
function expected(net: Readonly<PolkadexNetworkConfig>): Want[] {
  const tn = net.isTestnet, site = net.siteUrl, usdt = tn ? 'tUSDT' : 'USDT', app = tn ? T : 'Polkapool';
  const swapAlt = ALT('Swap', `a PDEX to ${usdt} swap`, 'Exchange tokens straight from your wallet.', tn);
  const pages: Want[] = [
    { file: 'index.html', title: app, description: COPY['app.description'], url: site, image: `${site}og/swap.png`, alt: swapAlt },
    { file: 'swap.html', title: `Swap | ${app}`, description: 'Exchange tokens straight from your wallet.', url: `${site}swap`, image: `${site}og/swap.png`, alt: swapAlt },
    { file: 'pool.html', title: `Pool | ${app}`, description: 'Add tokens, manage your share, or withdraw to your wallet.', url: `${site}pool`, image: `${site}og/pool.png`,
      alt: ALT('Pool', `the PDEX and ${usdt} pool and its share bar`, 'Add tokens, manage your share, or withdraw to your wallet.', tn) },
    { file: 'activity.html', title: `Activity | ${app}`, description: 'Your swaps, pool changes and moves, saved in this browser.', url: `${site}activity`, image: `${site}og/activity.png`,
      alt: ALT('Activity', 'a list of swaps and pool changes', 'Your swaps, pool changes and moves, saved in this browser.', tn) },
    { file: 'status.html', title: `Status | ${app}`, description: 'New swaps, price checks and moves across networks.', url: `${site}status`, image: `${site}og/status.png`,
      alt: ALT('Status', 'the Connection, Price checks, New swaps and Pool rows', 'New swaps, price checks and moves across networks.', tn) },
    { file: 'help.html', title: `Help | ${app}`, description: COPY['help.realApp'], url: `${site}help`, image: `${site}og/help.png`,
      alt: ALT('Help', 'a question mark over a list of help topics', COPY['help.realApp'], tn) },
  ];
  if (tn) pages.push({ file: 'faucet.html', title: `Get test tokens | ${app}`, description: 'Request test PDEX and tUSDT together for your Polkadex test wallet.', url: `${site}faucet`, image: `${site}og/faucet.png`,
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
