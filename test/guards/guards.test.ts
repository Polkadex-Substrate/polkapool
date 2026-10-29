// Every guard is proved FAILING on a deliberately broken tree, with a readable
// message that names the file and the reason, before it is trusted; then
// proved passing. A guard that has never been seen failing proves nothing.
// Broken trees are built in a temp dir, never committed.

import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'pdex-swap-guard-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function run(guard: string, root?: string, env: Record<string, string> = {}): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards', `${guard}.sh`)], {
    encoding: 'utf8',
    env: { ...process.env, ...(root ? { GUARD_ROOT: root } : {}), ...env },
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const GOOD_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://polkadex-testnet.polkadex.ee; object-src 'none'; base-uri 'none'; form-action 'none'";
const html = (csp: string | null, extraHead = '') => `<!doctype html><html><head>${csp === null ? '' : `<meta http-equiv="Content-Security-Policy" content="${csp}" />`}${extraHead}<script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>`;
const goodDist = (js = 'console.log(1)') => ({ 'dist/index.html': html(GOOD_CSP), 'dist/assets/index-abc.js': js });
const EN = readFileSync(join(REPO, 'src/copy/en.ts'), 'utf8');
// Built from code points so this file itself stays dash-free for the dashes guard.
const EM = String.fromCharCode(0x2014);
const EN_DASH = String.fromCharCode(0x2013);

describe('keyed-url', () => {
  test('FAILS on a keyed URL and a dead vendor, naming file and line', () => {
    const r = run('keyed-url', tree({
      'src/a.ts': "export const u = 'wss://lb.drpc.org/ogws?network=eth&dkey=0123456789abcdef0123456789abcdef';\n",
      'src/b.ts': "\nexport const d = 'wss://polkadex.api.onfinality.io/public-ws';\n",
      'src/c.ts': "export const k = 'https://eth-mainnet.g.alchemy.com/v2/abcdefghijklmnopqrstuvwx';\n",
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL keyed-url: src\/a\.ts:1: wss:\/\/lb\.drpc\.org.*looks like a key/);
    expect(r.out).toMatch(/FAIL keyed-url: src\/b\.ts:2: dead RPC vendor/);
    expect(r.out).toMatch(/FAIL keyed-url: src\/c\.ts:1: https:\/\/eth-mainnet/);
  });
  test('passes on a free endpoint, and on the real tree', () => {
    expect(run('keyed-url', tree({ 'src/a.ts': "export const u = 'wss://polkadex-testnet.polkadex.ee';\n" })).code).toBe(0);
    expect(run('keyed-url').code).toBe(0);
  });
});

describe('banned-words', () => {
  test('FAILS on banned copy and on text inside a component', () => {
    const bad = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool slippage for the bridge, keep the ED',");
    const r = run('banned-words', tree({ 'src/copy/en.ts': bad, 'src/x/A.tsx': 'export const A = () => <p>Hello there</p>;\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL banned-words: src\/copy\/en\.ts:\d+: 'nav\.pool' uses banned word\(s\) "slippage" "bridge" "ED"/);
    expect(r.out).toMatch(/FAIL banned-words: src\/x\/A\.tsx:1: text written in the component/);
  });
  test('a banned-ok comment allows only the words it names', () => {
    const ok = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool bridge',  // banned-ok: bridge (test)");
    expect(run('banned-words', tree({ 'src/copy/en.ts': ok })).code).toBe(0);
    const partly = EN.replace("'nav.pool': 'Pool',", "'nav.pool': 'Pool bridge gas',  // banned-ok: bridge (test)");
    const r = run('banned-words', tree({ 'src/copy/en.ts': partly }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"gas"/);
    expect(r.out).not.toMatch(/"bridge"/);
  });
  test('FAILS when the copy file or the banned list is missing', () => {
    expect(run('banned-words', tree({ 'src/other.ts': '' })).out).toMatch(/src\/copy\/en\.ts not found/);
    const emptied = EN.replace(/BANNED-WORDS-BEGIN[\s\S]*BANNED-WORDS-END/, 'BANNED-WORDS-BEGIN\nBANNED-WORDS-END');
    expect(run('banned-words', tree({ 'src/copy/en.ts': emptied })).out).toMatch(/list must not be empty/);
  });
  test('passes on the real tree', () => {
    expect(run('banned-words').code).toBe(0);
  });
});

describe('dashes', () => {
  test('FAILS on an en or em dash anywhere in our files', () => {
    const r = run('dashes', tree({ 'README.md': `ok\nnot ok ${EM} here\n`, 'src/a.ts': `// a ${EN_DASH} b\n` }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL dashes: README\.md:2: contains an en or em dash/);
    expect(r.out).toMatch(/FAIL dashes: src\/a\.ts:1:/);
  });
  test('passes with plain hyphens, ignores node_modules, and passes on the real tree', () => {
    expect(run('dashes', tree({ 'a.md': 'a - b\n', 'node_modules/x/y.js': EM })).code).toBe(0);
    expect(run('dashes').code).toBe(0);
  });
});

describe('core-purity', () => {
  test('FAILS on a package import, an import leaving core, and a browser global', () => {
    const r = run('core-purity', tree({
      'src/core/a/bad.ts': "import x from 'react';\nimport { L } from '../../config/limits.ts';\nexport const f = () => fetch('x');\n",
      'src/config/limits.ts': 'export const L = 1;\n',
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:1: imports package 'react'/);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:2: import '\.\.\/\.\.\/config\/limits\.ts' leaves src\/core/);
    expect(r.out).toMatch(/src\/core\/a\/bad\.ts:3: uses 'fetch'/);
  });
  test('passes on core-only imports with globals only in comments; passes on the real tree', () => {
    expect(run('core-purity', tree({ 'src/core/a.ts': "// window is fine in a comment\nimport { b } from './b.ts';\nexport const a = b;\n", 'src/core/b.ts': 'export const b = 1;\n' })).code).toBe(0);
    expect(run('core-purity').code).toBe(0);
  });
});

describe('lockfile-audit', () => {
  const lock = (resolved: string, deps: Record<string, string> = {}) => JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': {},
      'node_modules/a': { version: '1.0.0', resolved, integrity: 'sha512-x', dependencies: deps },
      'node_modules/b': { version: '2.0.0', resolved: 'https://registry.npmjs.org/b/-/b-2.0.0.tgz', integrity: 'sha512-y' },
    },
  });
  test('FAILS on a range in package.json, a non-registry tarball, and an unpinned loose spec', () => {
    const r = run('lockfile-audit', tree({
      'package.json': JSON.stringify({ dependencies: { a: '^1.0.0' }, overrides: {} }),
      'package-lock.json': lock('http://evil.example/a.tgz', { b: 'latest' }),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/package\.json dependencies\.a is ""\^1\.0\.0""; pin an exact/);
    expect(r.out).toMatch(/node_modules\/a resolves from http:\/\/evil\.example/);
    expect(r.out).toMatch(/node_modules\/a dependencies "b": "latest" is unpinned/);
  });
  test('FAILS without a lockfile', () => {
    expect(run('lockfile-audit', tree({ 'package.json': '{}' })).out).toMatch(/package-lock\.json not found/);
  });
  test('passes when pinned by an override, and on the real tree', () => {
    expect(run('lockfile-audit', tree({
      'package.json': JSON.stringify({ dependencies: { a: '1.0.0' }, overrides: { b: '2.0.0' } }),
      'package-lock.json': lock('https://registry.npmjs.org/a/-/a-1.0.0.tgz', { b: '*' }),
    })).code).toBe(0);
    expect(run('lockfile-audit').code).toBe(0);
  });
});

describe('mainnet-nulls', () => {
  test('FAILS for a mainnet release on today’s config, naming each null', () => {
    const r = run('mainnet-nulls', undefined, { RELEASE_NETWORK: 'polkadex' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL mainnet-nulls: mainnet value genesisHash is null/);
    expect(r.out).toMatch(/mainnet value assets\.USDT is null/);
  });
  test('FAILS on a broken config shape in a copied tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'pdex-swap-guard-'));
    made.push(root);
    cpSync(join(REPO, 'src'), join(root, 'src'), { recursive: true });
    const p = join(root, 'src/config/networks.ts');
    writeFileSync(p, readFileSync(p, 'utf8').replace("'wss://polkadex-testnet.polkadex.ee']),\n    crossCheck", "'https://polkadex-testnet.polkadex.ee']),\n    crossCheck"));
    const r = run('mainnet-nulls', root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/config shape problem: testnet: rpc\.endpoints\[0\]: must be wss/);
  });
  test('passes for a testnet release and reports the mainnet nulls', () => {
    const r = run('mainnet-nulls');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/mainnet still has 6 null value\(s\)/);
  });
});

describe('sdk-confinement', () => {
  test('FAILS on an SDK import outside the worker, the SDK in package.json, and SDK code in dist', () => {
    const r = run('sdk-confinement', tree({
      'package.json': JSON.stringify({ dependencies: { '@hyperbridge/sdk': '2.5.0' } }),
      'src/x.ts': "import { IsmpClient } from '@hyperbridge/sdk';\n",
      'dist/assets/main.js': 'function postRequestTimeoutStream(){}',
    }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/package\.json lists @hyperbridge\/sdk/);
    expect(r.out).toMatch(/src\/x\.ts:1: imports @hyperbridge\/sdk; only src\/bridge\/hbWorker\.ts may/);
    expect(r.out).toMatch(/dist\/assets\/main\.js: contains Hyperbridge SDK code/);
  });
  test('the worker file may import it; the real tree passes', () => {
    expect(run('sdk-confinement', tree({ 'package.json': '{}', 'src/bridge/hbWorker.ts': "import '@hyperbridge/sdk';\n" })).code).toBe(0);
    expect(run('sdk-confinement').code).toBe(0);
  });
});

describe('csp-present', () => {
  test('FAILS without dist, without the meta tag, with unsafe-inline, and with an inline or foreign script', () => {
    expect(run('csp-present', tree({ 'src/a.ts': '' })).out).toMatch(/dist\/index\.html not found .*Run npm run build first/);
    expect(run('csp-present', tree({ 'dist/index.html': html(null) })).out).toMatch(/has no <meta http-equiv="Content-Security-Policy"> tag/);
    const loose = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'unsafe-inline'")) }));
    expect(loose.code).toBe(1);
    expect(loose.out).toMatch(/script-src must be 'self'/);
    expect(loose.out).toMatch(/allows unsafe-inline/);
    const inline = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, '<script>alert(1)</script><script src="https://cdn.example/x.js"></script>') }));
    expect(inline.code).toBe(1);
    expect(inline.out).toMatch(/inline or foreign script tag: <script>/);
    expect(inline.out).toMatch(/points at another origin/);
    const conn = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP.replace("connect-src 'self'", "connect-src 'self' http://plain.example")) }));
    expect(conn.out).toMatch(/connect-src entry 'http:\/\/plain\.example'/);
  });
  test('passes on a strict meta CSP with only same-origin scripts', () => {
    expect(run('csp-present', tree(goodDist())).code).toBe(0);
  });
  test('a canonical link to the public address is allowed; a foreign stylesheet or preload next to it is not', () => {
    const canonical = '<link rel="canonical" href="https://swap.polkadex.ee/" />';
    expect(run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, `${canonical}<script type="module" src="./assets/index-abc.js"></script>`) })).code).toBe(0);
    for (const bad of ['<link rel="stylesheet" href="https://fonts.example/x.css" />', '<link rel="modulepreload" href="//cdn.example/x.js" />']) {
      const r = run('csp-present', tree({ 'dist/index.html': html(GOOD_CSP, `${canonical}${bad}`) }));
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/points at another origin: <link rel="(stylesheet|modulepreload)"/);
    }
  });
});

describe('no-dev-bypass', () => {
  const GATE = 'const g = "status-gate-v1";';
  test('FAILS when the bypass marker is in dist, naming file and marker', () => {
    const r = run('no-dev-bypass', tree(goodDist(`${GATE}console.warn("POLKADEX_SWAP_DEV_STATUS_BYPASS: on")`)));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-dev-bypass: dist\/assets\/index-abc\.js:1:POLKADEX_SWAP_DEV_STATUS_BYPASS .*compiled into this build/);
  });
  test('FAILS when the gate itself is missing (absence of the bypass would prove nothing)', () => {
    const r = run('no-dev-bypass', tree(goodDist('console.log(1)')));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-dev-bypass: gate id 'status-gate-v1' not found in dist/);
  });
  test('FAILS when dist is missing', () => {
    const r = run('no-dev-bypass', tree({ 'src/a.ts': '' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/dist\/index\.html not found/);
  });
  test('passes when the gate is present and the marker is not', () => {
    expect(run('no-dev-bypass', tree(goodDist(GATE))).code).toBe(0);
  });
  test('real builds: a development-mode build is caught, a production build passes', () => {
    const dev = mkdtempSync(join(tmpdir(), 'pdex-swap-devbuild-'));
    const prod = mkdtempSync(join(tmpdir(), 'pdex-swap-prodbuild-'));
    made.push(dev, prod);
    const vite = join(REPO, 'node_modules/vite/bin/vite.js');
    // NODE_ENV is set explicitly: vitest runs with NODE_ENV=test, which vite treats as not production.
    const b = (mode: string, out: string) => spawnSync('node', [vite, 'build', '--mode', mode, '--outDir', join(out, 'dist'), '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, NODE_ENV: mode } });
    expect(b('development', dev).status).toBe(0);
    expect(b('production', prod).status).toBe(0);
    const bad = run('no-dev-bypass', dev);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/POLKADEX_SWAP_DEV_STATUS_BYPASS.*compiled into this build/);
    const good = run('no-dev-bypass', prod);
    expect(good.out).toMatch(/OK   no-dev-bypass/);
    expect(good.code).toBe(0);
  });
});

describe('no-test-signer', () => {
  test('FAILS when the test signer marker or a dev key reaches dist or src', () => {
    const r = run('no-test-signer', tree({ ...goodDist('const m = "POLKADEX_SWAP_TEST_SIGNER";'), 'src/w.ts': "addFromUri('//Alice')\n" }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL no-test-signer: dist\/assets\/index-abc\.js:1:POLKADEX_SWAP_TEST_SIGNER/);
    expect(r.out).toMatch(/src\/w\.ts:1:\/\/Alice/);
  });
  test('passes on a clean dist', () => {
    expect(run('no-test-signer', tree(goodDist())).code).toBe(0);
  });
});

describe('bundle-budget', () => {
  test('FAILS over an explicit budget and when index.html points at a missing file', () => {
    const r = run('bundle-budget', tree(goodDist('x'.repeat(1000))), { BUNDLE_BUDGET_BYTES: '10' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/first load is 1000 bytes, over the budget of 10 bytes/);
    const missing = run('bundle-budget', tree({ 'dist/index.html': html(GOOD_CSP) }));
    expect(missing.out).toMatch(/references assets\/index-abc\.js but the file is missing/);
  });
  test('prints sizes and passes while the budget is not set; passes within a budget', () => {
    const r = run('bundle-budget', tree(goodDist('x'.repeat(1000))));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/budget not set yet \(spike S1 sets it\); measured first load 1000 bytes/);
    expect(run('bundle-budget', tree(goodDist('x'.repeat(1000))), { BUNDLE_BUDGET_BYTES: '5000' }).code).toBe(0);
  });
});
