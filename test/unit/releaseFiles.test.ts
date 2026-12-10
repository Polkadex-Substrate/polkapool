// Release manifest and _headers (scripts/release/lib/manifest.ts, headers.ts).
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildManifest, digestInput, manifestText, MANIFEST_FILE, readTree, readWorkerSources, sha256Hex, WORKER_SOURCES } from '../../scripts/release/lib/manifest.ts';
import { headerCsp, headerRules, headersFileText, IMMUTABLE, NO_CACHE, NO_STORE, parseHeadersFile } from '../../scripts/release/lib/headers.ts';
import { buildCsp } from '../../src/config/csp.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';

const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
function dir(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-release-'));
  made.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}
const META = { name: 'polkapool', version: '0.1.0', commit: 'abcdef012345', network: 'polkadex-testnet' };
const enc = (s: string) => new TextEncoder().encode(s);

describe('manifest', () => {
  test('hashes every file, sorts bytewise, leaves itself out, and has no timestamp', () => {
    const m = buildManifest([
      { path: 'index.html', bytes: enc('<html>') }, { path: 'assets/b.js', bytes: enc('b') },
      { path: 'B.txt', bytes: enc('B') }, { path: MANIFEST_FILE, bytes: enc('old') },
    ], META);
    expect(m.files.map((f) => f.path)).toEqual(['B.txt', 'assets/b.js', 'index.html']);
    expect(m.files[0]).toEqual({ path: 'B.txt', sha256: sha256Hex('B'), size: 1 });
    expect(m.filesDigest).toBe(sha256Hex(digestInput(m.files)));
    expect(digestInput(m.files).split('\n')[0]).toBe(`${sha256Hex('B')}  ./B.txt`);
    expect(m).toMatchObject({ v: 1, ...META, algorithm: 'sha256' });
    expect(manifestText(m).endsWith('}\n')).toBe(true);
    expect(manifestText(m)).not.toMatch(/time|date/i);
  });
  test.each(['', '/abs', 'a/../b', 'a//b', './a', 'a\\b', 'a\nb'])('refuses unsafe path %j', (p) => {
    expect(() => buildManifest([{ path: p, bytes: enc('x') }], META)).toThrow(/unsafe path/);
  });
  test('refuses duplicates and an empty release', () => {
    expect(() => buildManifest([{ path: 'a', bytes: enc('1') }, { path: 'a', bytes: enc('2') }], META)).toThrow(/duplicate/);
    expect(() => buildManifest([{ path: MANIFEST_FILE, bytes: enc('1') }], META)).toThrow(/nothing/);
  });
  test('filesDigest equals the documented shell recipe (find, LC_ALL=C sort, sha256 of the sha256 lines)', () => {
    const d = dir({ 'index.html': 'i', 'assets/x-1.js': 'x', 'assets/Y.css': 'y', '_headers': 'h', 'fonts/f.woff2': 'f', [MANIFEST_FILE]: 'ignored' });
    const m = buildManifest(readTree(d), META);
    const sha = spawnSync('bash', ['-c', 'command -v sha256sum >/dev/null && echo sha256sum || echo "shasum -a 256"'], { encoding: 'utf8' }).stdout.trim();
    const recipe = `cd "${d}" && find . -type f ! -name ${MANIFEST_FILE} | LC_ALL=C sort | while IFS= read -r f; do ${sha} "$f"; done | ${sha} | cut -d' ' -f1`;
    expect(spawnSync('bash', ['-c', recipe], { encoding: 'utf8' }).stdout.trim()).toBe(m.filesDigest);
    expect(m.files.map((f) => f.path)).toEqual(['_headers', 'assets/Y.css', 'assets/x-1.js', 'fonts/f.woff2', 'index.html']);
  });
  test('the not-found Worker source is fingerprinted: listed apart, and part of filesDigest (dist lines first, then the Worker lines)', () => {
    const dist = [{ path: 'index.html', bytes: enc('<html>') }, { path: 'assets/b.js', bytes: enc('b') }];
    const worker = [{ path: 'worker/notFound.ts', bytes: enc('nf') }, { path: 'wrangler.jsonc', bytes: enc('{}') }, { path: 'worker/index.ts', bytes: enc('ix') }];
    const m = buildManifest(dist, META, undefined, undefined, worker);
    expect(m.workerFiles!.map((f) => f.path)).toEqual(['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc']);
    expect(m.workerFiles![0]).toEqual({ path: 'worker/index.ts', sha256: sha256Hex('ix'), size: 2 });
    expect(m.workerDigest).toBe(sha256Hex(digestInput(m.workerFiles!)));
    expect(m.filesDigest).toBe(sha256Hex(digestInput(m.files) + digestInput(m.workerFiles!)));
    expect(m.files.map((f) => f.path)).toEqual(['assets/b.js', 'index.html']);
    const changed = buildManifest(dist, META, undefined, undefined, [{ path: 'worker/index.ts', bytes: enc('IX') }, worker[0]!, worker[1]!]);
    expect(changed.filesDigest).not.toBe(m.filesDigest);
    expect(changed.workerDigest).not.toBe(m.workerDigest);
    expect(buildManifest(dist, META).filesDigest).toBe(sha256Hex(digestInput(buildManifest(dist, META).files)));
    expect('workerDigest' in buildManifest(dist, META)).toBe(false);
  });
  test('Worker sources go through the same path and duplicate checks', () => {
    const dist = [{ path: 'a', bytes: enc('1') }];
    expect(() => buildManifest(dist, META, undefined, undefined, [{ path: '../x', bytes: enc('x') }])).toThrow(/unsafe path/);
    expect(() => buildManifest(dist, META, undefined, undefined, [{ path: 'w', bytes: enc('1') }, { path: 'w', bytes: enc('2') }])).toThrow(/duplicate/);
  });
  test('readWorkerSources reads exactly worker/index.ts, worker/notFound.ts and wrangler.jsonc from a root, and says which one is missing', () => {
    expect(WORKER_SOURCES).toEqual(['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc']);
    const d = dir({ 'worker/index.ts': 'i', 'worker/notFound.ts': 'n', 'wrangler.jsonc': 'w', 'worker/extra.ts': 'e' });
    expect(readWorkerSources(d).map((f) => [f.path, new TextDecoder().decode(f.bytes)])).toEqual([['worker/index.ts', 'i'], ['worker/notFound.ts', 'n'], ['wrangler.jsonc', 'w']]);
    expect(() => readWorkerSources(dir({ 'worker/index.ts': 'i', 'wrangler.jsonc': 'w' }))).toThrow(/worker\/notFound\.ts is missing/);
  });
  test('filesDigest with the Worker equals the documented shell recipe (site files, then the three Worker source files)', () => {
    const d = dir({ 'index.html': 'i', 'assets/x-1.js': 'x' });
    const r = dir({ 'worker/index.ts': 'i', 'worker/notFound.ts': 'n', 'wrangler.jsonc': 'w' });
    const m = buildManifest(readTree(d), META, undefined, undefined, readWorkerSources(r));
    const sha = spawnSync('bash', ['-c', 'command -v sha256sum >/dev/null && echo sha256sum || echo "shasum -a 256"'], { encoding: 'utf8' }).stdout.trim();
    const recipe = `{ (cd "${d}" && find . -type f ! -name ${MANIFEST_FILE} | LC_ALL=C sort | while IFS= read -r f; do ${sha} "$f"; done); (cd "${r}" && for f in worker/index.ts worker/notFound.ts wrangler.jsonc; do ${sha} "./$f"; done); } | ${sha} | cut -d' ' -f1`;
    expect(spawnSync('bash', ['-c', recipe], { encoding: 'utf8' }).stdout.trim()).toBe(m.filesDigest);
    expect(readFileSync(join(__dirname, '../../docs/RELEASE.md'), 'utf8')).toContain('for f in worker/index.ts worker/notFound.ts wrangler.jsonc');
  });
  test('readTree refuses a symbolic link', () => {
    const d = dir({ 'a.txt': 'a' });
    symlinkSync(join(d, 'a.txt'), join(d, 'link.txt'));
    expect(() => readTree(d)).toThrow(/symbolic link in release: link.txt/);
  });
});

describe('_headers', () => {
  test('CSP header is the meta CSP plus frame-ancestors, for each network', () => {
    expect(headerCsp(TESTNET)).toBe(`${buildCsp(TESTNET)}; frame-ancestors 'none'`);
    expect(headerCsp(MAINNET)).toContain('https://swap.polkadex.ee');
    expect(headerCsp(TESTNET)).toContain('connect-src \'self\' wss://polkadex-testnet.polkadex.ee https://swap-testnet.polkadex.ee');
  });
  test('the file sets security headers once and cache per path, never Cache-Control under /*', () => {
    const rules = parseHeadersFile(headersFileText(TESTNET));
    const all = rules.get('/*')!;
    expect(all.get('x-frame-options')).toBe('DENY');
    expect(all.get('x-content-type-options')).toBe('nosniff');
    expect(all.get('referrer-policy')).toBe('no-referrer');
    expect(all.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    expect(all.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(all.get('permissions-policy')).toContain('camera=()');
    expect(all.get('content-security-policy')).toBe(headerCsp(TESTNET));
    expect(all.has('cache-control')).toBe(false);
    expect(rules.get('/assets/*')!.get('cache-control')).toBe(IMMUTABLE);
    for (const p of ['/', '/index.html', '/version.json', '/release-manifest.json']) expect(rules.get(p)!.get('cache-control')).toBe(NO_CACHE);
    expect(rules.get('/status.json')!.get('cache-control')).toBe(NO_STORE);
    expect(rules.get('/status.json')!.get('access-control-allow-origin')).toBe('*');
    expect([...rules.keys()]).toEqual(headerRules(TESTNET).map(([p]) => p));
    expect(headersFileText(TESTNET).startsWith('# Generated by scripts/release/postbuild.mjs')).toBe(true);
  });
  test('each share address is re-checked on every visit like index.html; mainnet has no faucet address (issue #187)', () => {
    const testnet = parseHeadersFile(headersFileText(TESTNET)), mainnet = parseHeadersFile(headersFileText(MAINNET));
    for (const p of ['/swap', '/pool', '/activity', '/status', '/help', '/faucet']) expect(testnet.get(p)?.get('cache-control'), p).toBe(NO_CACHE);
    for (const p of ['/swap', '/pool', '/activity', '/status', '/help']) expect(mainnet.get(p)?.get('cache-control'), p).toBe(NO_CACHE);
    expect(mainnet.has('/faucet')).toBe(false);
  });
  test('parser refuses a header line before any path and a line without a colon', () => {
    expect(() => parseHeadersFile('  X-A: 1\n')).toThrow(/malformed _headers line: X-A: 1/);
    expect(() => parseHeadersFile('/*\n  nocolon\n')).toThrow(/malformed/);
    expect(parseHeadersFile('# c\n\n/a\n  K: v: w\n').get('/a')!.get('k')).toBe('v: w');
  });
});

describe('share pages and preview images (issue #187)', () => {
  const ROOT = join(__dirname, '../..');
  function postbuild(network: string, index: string) {
    const d = dir({ 'index.html': index });
    const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(ROOT, 'scripts/release/postbuild.mjs')], {
      cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: { ...process.env, NETWORK: network, VITE_POLKADEX_RPC_URL: '', DIST_DIR: d, APP_COMMIT: META.commit },
    });
    return { d, r };
  }
  test.each([TESTNET, MAINNET])('postbuild on $id writes each share page from index.html and copies its image, all in the manifest', async (net) => {
    const { pagesOf, previewTags, sharePage } = await import('../../src/config/pages.ts');
    const index = `<!doctype html>\n<html><head>\n    ${previewTags(net, 'swap', true)}\n</head></html>\n`;
    const { d, r } = postbuild(net.id, index);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const listed = (JSON.parse(readFileSync(join(d, MANIFEST_FILE), 'utf8')) as { files: Array<{ path: string }> }).files.map((f) => f.path);
    expect(readdirSync(d).filter((f) => f.endsWith('.html')).sort()).toEqual(['index.html', ...pagesOf(net).map((p) => `${p}.html`)].sort());
    expect(readdirSync(join(d, 'previews')).sort()).toEqual(pagesOf(net).map((p) => `${p}.png`).sort());
    for (const p of pagesOf(net)) {
      expect(readFileSync(join(d, `${p}.html`), 'utf8')).toBe(sharePage(index, net, p));
      expect(readFileSync(join(d, 'previews', `${p}.png`)).equals(readFileSync(join(ROOT, 'previews', net.id, `${p}.png`))), p).toBe(true);
      expect(listed).toEqual(expect.arrayContaining([`${p}.html`, `previews/${p}.png`]));
    }
  }, 120_000);
  test('postbuild refuses an index.html without the root link-preview tags, with one line', () => {
    const { r } = postbuild('polkadex-testnet', '<!doctype html><html></html>');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^postbuild: index.html does not hold the root link-preview tags exactly once/m);
  }, 120_000);
});
