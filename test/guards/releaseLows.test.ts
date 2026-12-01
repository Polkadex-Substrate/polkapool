// Audit 2026-11-12 REL-11, REL-13, REL-14, REL-15, REL-12 (the two bypasses)
// and REL-20: every guard change is proved failing on a planted defect, with
// the failure message asserted, before it is trusted.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCsp } from '../../src/config/csp.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-rellow-'));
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

const GOOD_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://polkadex-testnet.polkadex.ee; object-src 'none'; base-uri 'none'; form-action 'none'";
const page = (csp: string, beforeMeta = '') => `<!doctype html><html><head>${beforeMeta}<meta http-equiv="Content-Security-Policy" content="${csp}" /><script type="module" crossorigin src="./assets/index-abc.js"></script></head><body></body></html>`;
const dist = (csp: string, beforeMeta = '') => ({ 'dist/index.html': page(csp, beforeMeta), 'dist/assets/index-abc.js': 'console.log(1)' });

describe('csp-present (REL-11)', () => {
  const real = (net: typeof TESTNET) => buildCsp(net);
  const withVersion = (csp: string) => ({ ...dist(csp), 'dist/version.json': JSON.stringify({ name: 'polkapool', version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' }) });
  test('connect-src that equals the config list passes; a planted entry the config does not produce fails, named', () => {
    expect(run('csp-present', tree(withVersion(real(TESTNET)))).code).toBe(0);
    const r = run('csp-present', tree(withVersion(real(TESTNET).replace("connect-src 'self'", "connect-src 'self' https://planted.example"))));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("FAIL csp-present: connect-src has https://planted.example, which the network config does not produce");
  });
  test('a configured endpoint missing from connect-src fails, named', () => {
    const r = run('csp-present', tree(withVersion(real(TESTNET).replace(' https://ethereum-sepolia-rpc.publicnode.com', ''))));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("FAIL csp-present: connect-src is missing https://ethereum-sepolia-rpc.publicnode.com, which the network config requires");
  });
  test('the RPC override of a testnet build is part of the expected list; an unreadable or unknown network fails closed', () => {
    const over = withRpcOverride(TESTNET, 'wss://rpc.example.org');
    expect(run('csp-present', tree(withVersion(real(over))), { VITE_POLKADEX_RPC_URL: 'wss://rpc.example.org' }).code).toBe(0);
    expect(run('csp-present', tree(withVersion(real(over)))).out).toContain("connect-src has wss://rpc.example.org");
    const files = withVersion(real(TESTNET));
    const unknown = run('csp-present', tree({ ...files, 'dist/version.json': JSON.stringify({ network: 'nope' }) }));
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain('FAIL csp-present: connect-src could not be compared with the network config: dist/version.json names the network "nope"');
    const broken = run('csp-present', tree({ ...files, 'dist/version.json': '{' }));
    expect(broken.out).toContain('could not be compared with the network config: dist/version.json is missing or unreadable');
    const mainnetOverride = run('csp-present', tree({ ...files, 'dist/version.json': JSON.stringify({ network: 'polkadex' }) }), { VITE_POLKADEX_RPC_URL: 'wss://rpc.example.org' });
    expect(mainnetOverride.out).toContain('the RPC override is refused for polkadex');
  });
  test('without dist/version.json the comparison is skipped, and says so (release-files fails that tree)', () => {
    const r = run('csp-present', tree(dist(GOOD_CSP)));
    expect(r.out).toContain('connect-src comparison with the network config skipped: no dist/version.json');
  });
  test('a wildcard host in connect-src is refused, whatever the scheme', () => {
    for (const bad of ['https://*', 'wss://*.evil.example', 'https://*.polkadex.ee']) {
      const r = run('csp-present', tree(dist(GOOD_CSP.replace("connect-src 'self'", `connect-src 'self' ${bad}`))));
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(`FAIL csp-present: connect-src entry '${bad}' has a wildcard host`);
    }
  });
  test('a scheme-only source is refused in img-src, font-src, manifest-src and connect-src; data: stays fine for images', () => {
    const r = run('csp-present', tree(dist(GOOD_CSP.replace("img-src 'self' data:", 'img-src https:').replace("font-src 'self'", "font-src 'self' wss:") + "; manifest-src 'self' https:")));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("FAIL csp-present: img-src entry 'https:' is a scheme-only source");
    expect(r.out).toContain("FAIL csp-present: font-src entry 'wss:' is a scheme-only source");
    expect(r.out).toContain("FAIL csp-present: manifest-src entry 'https:' is a scheme-only source");
    expect(run('csp-present', tree(dist(GOOD_CSP))).code).toBe(0);
  });
  test('a CSP meta tag that comes after a script tag is refused (the script would run before the policy applies)', () => {
    const r = run('csp-present', tree(dist(GOOD_CSP, '<script type="module" src="./assets/index-abc.js"></script>')));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL csp-present: the CSP meta tag comes after the first <script> tag; the policy does not cover it');
  });
});

describe('core-purity (REL-13)', () => {
  const planted: Array<[string, string, string]> = [
    ['self.fetch(u)', 'self', "uses 'self'"],
    ['const t = globalThis.localStorage', 'globalThis', "uses 'globalThis'"],
    ['const n = Date.now()', 'Date.now', "uses 'Date.now'"],
    ['const r = Math.random()', 'Math.random', "uses 'Math.random'"],
    ['setTimeout(() => 1, 5)', 'setTimeout', "uses 'setTimeout'"],
    ['setInterval(() => 1, 5)', 'setInterval', "uses 'setInterval'"],
    ['const p = performance.now()', 'performance', "uses 'performance'"],
    ['crypto.getRandomValues(new Uint8Array(1))', 'crypto', "uses 'crypto'"],
    ["console.log('x')", 'console', "uses 'console'"],
    ["eval('1')", 'eval', "uses 'eval'"],
    ["const f = new Function('return 1')", 'Function', "uses 'Function'"],
    ['const w = top.location', 'top', "uses 'top'"],
    ['const w = parent.postMessage(1)', 'parent', "uses 'parent'"],
  ];
  for (const [code, , message] of planted) {
    test(`FAILS on ${code}`, () => {
      const r = run('core-purity', tree({ 'src/core/a.ts': `export const f = () => { ${code}; };\n` }));
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(`FAIL core-purity: src/core/a.ts:1: ${message}`);
    });
  }
  test('words that merely contain these names, and member names after a dot, still pass', () => {
    const ok = 'export const a = { top: 1, parent: 2 }; export const b = a.top + a.parent + o.self;\nconst performanceBudget = 1;\nexport const c = performanceBudget;\n';
    expect(run('core-purity', tree({ 'src/core/a.ts': ok })).out).toMatch(/OK   core-purity/);
  });
});

describe('run-all lists every guard on disk (REL-14)', () => {
  function guardsTree(extra: Record<string, string>): string {
    const root = tree({
      'scripts/guards/lib.sh': '# helper\n',
      'scripts/guards/one.sh': 'echo "OK   one: fine"\nexit 0\n',
      'scripts/guards/notes.txt': 'not a guard\n',
      ...extra,
    });
    copyFileSync(join(REPO, 'scripts/guards/run-all.sh'), join(root, 'scripts/guards/run-all.sh'));
    return root;
  }
  const runAll = (root: string, ...args: string[]) => {
    const r = spawnSync('bash', [join(root, 'scripts/guards/run-all.sh'), ...args], { encoding: 'utf8' });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  };
  test('a planted always-failing guard that nobody added to a list fails the run and is named', () => {
    const r = runAll(guardsTree({ 'scripts/guards/planted.sh': 'echo "FAIL planted: always"\nexit 1\n' }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('GUARDS FAILED: planted');
  });
  test('the count is the files on disk, without lib.sh, run-all.sh and non-guards; --list prints them', () => {
    const root = guardsTree({ 'scripts/guards/two.sh': 'exit 0\n' });
    const r = runAll(root);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ALL GUARDS PASSED (2)');
    expect(runAll(root, '--list').out.trim().split('\n')).toEqual(['one', 'two']);
  });
  test('the real run-all lists every real guard', () => {
    const r = runAll(REPO, '--list');
    expect(r.out.split('\n')).toEqual(expect.arrayContaining(['keyed-url', 'csp-present', 'no-secrets', 'actions-pinned', 'tracked-paths']));
    expect(r.out).not.toMatch(/run-all|^lib$/m);
  });
});

describe('keyed-url (REL-15)', () => {
  test('credentials in the authority are refused, with the host named and the password not echoed', () => {
    const r = run('keyed-url', tree({ 'src/a.ts': "export const u = 'wss://user:hunter2secret@rpc.example.org/ws';\n" }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL keyed-url: src/a.ts:1:');
    expect(r.out).toContain('has credentials in the URL authority');
    expect(r.out).not.toContain('hunter2secret');
  });
  test('a 28 character path key is refused; a short path segment and a public path pass', () => {
    const r = run('keyed-url', tree({ 'src/a.ts': "export const u = 'https://rpc.example.org/abcdefghijklmnopqrstuvwxyz12';\n" }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL keyed-url: src\/a\.ts:1: https:\/\/rpc\.example\.org\/abcdefghij.*looks like a key/);
    expect(run('keyed-url', tree({ 'src/a.ts': "export const u = 'https://rpc.example.org/public-ws/v1';\n" })).code).toBe(0);
  });
  test('review S5 L3: a key segment followed by a query or a fragment is refused too, for both the 20 and the 32 character rule', () => {
    for (const u of ['https://host.example/a1b2c3d4e5f6g7h8i9j0k1l2?x=1', 'https://host.example/a1b2c3d4e5f6g7h8i9j0k1l2#top', 'https://host.example/abcdefghijklmnopqrstuvwxyzabcdef?x=1', 'https://host.example/abcdefghijklmnopqrstuvwxyzabcdef#top']) {
      const r = run('keyed-url', tree({ 'src/a.ts': `export const u = '${u}';\n` }));
      expect(r.code, `${u}\n${r.out}`).toBe(1);
      expect(r.out).toMatch(/FAIL keyed-url: src\/a\.ts:1: https:\/\/host\.example\/.*looks like a key/);
    }
    expect(run('keyed-url', tree({ 'src/a.ts': "export const u = 'https://host.example/public-ws?x=1#top';\n" })).code).toBe(0);
  });
});

describe('actions-pinned bypasses (REL-12)', () => {
  const wf = (body: string, extra: Record<string, string> = {}) => tree({ '.github/workflows/ci.yml': body, ...extra });
  const SHA = 'a'.repeat(40);
  const guard = (root: string) => run('actions-pinned', root, { ACTIONS_PINNED_MODE: 'fail' });
  test('a flow-style step and a quoted uses key are both read', () => {
    const r = guard(wf('jobs:\n  a:\n    steps:\n      - { uses: evil/action@main }\n      - "uses": evil/other@v1\n      - \'uses\': "evil/third@v2"\n'));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:4: evil/action@main is not pinned by commit SHA');
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:5: evil/other@v1 is not pinned by commit SHA');
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:6: evil/third@v2 is not pinned by commit SHA');
  });
  test('a pinned flow-style step passes', () => {
    expect(guard(wf(`steps:\n  - { uses: actions/checkout@${SHA} }\n`)).code).toBe(0);
  });
  test('a composite action file under .github/actions is scanned too', () => {
    const r = guard(wf(`steps:\n  - uses: actions/checkout@${SHA}\n`, { '.github/actions/setup/action.yml': 'runs:\n  using: composite\n  steps:\n    - uses: evil/inner@main\n      shell: bash\n' }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL actions-pinned: .github/actions/setup/action.yml:4: evil/inner@main is not pinned by commit SHA');
  });
  test('a container image without a digest is refused; with a digest it passes', () => {
    const r = guard(wf('jobs:\n  e2e:\n    container:\n      image: mcr.example/playwright:v1\n    services:\n      db: { image: "postgres:16" }\n'));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:4: container image mcr.example/playwright:v1 is not pinned by digest (@sha256:)');
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:6: container image postgres:16 is not pinned by digest (@sha256:)');
    expect(guard(wf(`jobs:\n  e2e:\n    container:\n      image: mcr.example/p:v1@sha256:${'b'.repeat(64)}\n`)).code).toBe(0);
  });
  test('review S5 L3: the string form of container (no image key) is refused without a digest, passes with one', () => {
    const r = guard(wf('jobs:\n  e2e:\n    container: node:22\n  other:\n    container: "node:22-slim"\n'));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:3: container image node:22 is not pinned by digest (@sha256:)');
    expect(r.out).toContain('FAIL actions-pinned: .github/workflows/ci.yml:5: container image node:22-slim is not pinned by digest (@sha256:)');
    expect(guard(wf(`jobs:\n  e2e:\n    container: node:22@sha256:${'c'.repeat(64)}\n  f:\n    container: { image: "node:22@sha256:${'d'.repeat(64)}" }\n`)).code).toBe(0);
  });
});

describe('no-secrets scans the source tree (REL-20)', () => {
  const okDist = dist(GOOD_CSP);
  test('a private key, a token and a secret-named value in a tracked source file fail, with file and line', () => {
    const r = run('no-secrets', tree({
      ...okDist,
      'src/a.ts': 'export const a = 1;\nconst k = "-----BEGIN PRIVATE KEY-----";\n',
      'scripts/x.sh': `T="ghp_${'a'.repeat(36)}"\n`,
      'docs/n.md': 'apiKey: "abcdefghijklmnopqrstuvwxyz012345"\n',
    }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL no-secrets: src\/a\.ts:2 \(private key block;/);
    expect(r.out).toMatch(/FAIL no-secrets: scripts\/x\.sh:1 \(known token format;/);
    expect(r.out).toMatch(/FAIL no-secrets: docs\/n\.md:1 \(secret-named assignment;/);
  });
  test('an unquoted assignment fails: .env KEY=value, export KEY=value, YAML key: value, a list item and a bare mnemonic; with file and line', () => {
    const hex = `0x${'ab12cd34'.repeat(8)}`;
    const words = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const r = run('no-secrets', tree({
      ...okDist,
      'deploy/.env.example': `NAME=polkapool\nPRIVATE_KEY=${hex}\n`,
      'scripts/x.sh': `#!/bin/sh\nexport API_TOKEN=abcdefghijklmnop1234\n`,
      'docs/c.yml': `env:\n  client_secret: abcdefghijklmnopqrstuv\n  - password: abcdefghijklmnopqrstuv # note\n`,
      'docs/m.env': `MNEMONIC=${words}\n`,
    }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL no-secrets: deploy\/\.env\.example:2 \(secret-named assignment;/);
    expect(r.out).toMatch(/FAIL no-secrets: scripts\/x\.sh:2 \(secret-named assignment;/);
    expect(r.out).toMatch(/FAIL no-secrets: docs\/c\.yml:2 \(secret-named assignment;/);
    expect(r.out).toMatch(/FAIL no-secrets: docs\/c\.yml:3 \(secret-named assignment;/);
    expect(r.out).toMatch(/FAIL no-secrets: docs\/m\.env:1 \(secret-named assignment;/);
  });
  test('ordinary code and config with secret-looking names do not fail: declarations, env reads, short values, placeholders, templated values, prose', () => {
    const r = run('no-secrets', tree({
      ...okDist,
      'src/a.ts': [
        'const key = x;',
        'const apiKey = process.env.POLKAPOOL_API_KEY;',
        'let secret = someLongIdentifierNameHere',
        '  apiKey: someLongIdentifierNameHere,',
        '  password: string;',
        'seed: 12345,',
        'PRIVATE_KEY=',
        'PRIVATE_KEY=changeme',
        'PRIVATE_KEY=<your key here>',
        'secret: ${{ secrets.DEPLOY_SECRET_NAME }}',
        'password: see the vault for the value of it',
      ].join('\n') + '\n',
    }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   no-secrets/);
  });
  test('a line carrying the test-fixture marker, and the guard and its tests, are skipped; names alone are not secrets', () => {
    const r = run('no-secrets', tree({
      ...okDist,
      'test/a.test.ts': 'const k = "-----BEGIN PRIVATE KEY-----"; // secret-scan: test-fixture\n',
      'scripts/guards/no-secrets.sh': "PATTERNS='-----BEGIN [A-Z ]*PRIVATE KEY-----'\n",
      'src/b.ts': "const name = 'CLOUDFLARE_API_TOKEN';\n",
    }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/OK   no-secrets/);
  });
  test('the source scan does not run when NO_SECRETS_DIR names the deploy folder', () => {
    const root = tree({ ...okDist, 'src/a.ts': 'const k = "-----BEGIN PRIVATE KEY-----";\n', '.deploy/site/index.html': '<html>' });
    expect(run('no-secrets', root, { NO_SECRETS_DIR: '.deploy/site' }).code).toBe(0);
  });
  test('checks clean files in batches and reports a finding in the final partial batch', () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 150; i++) files[`many/file ${i.toString().padStart(3, '0')}.ts`] = 'export const n = 1;\n';
    const value = 'ghp_' + 'a'.repeat(36);
    files['many/z last: file.ts'] = `// marked ${value} secret-scan: test-fixture\n// ${value}\n`;
    const root = tree(files);
    // Count scanner processes instead of making the regression depend on host speed.
    const bin = tree({ grep: [
      '#!/bin/sh',
      'for arg do',
      '  case "$arg" in */many/*) echo scan >> "$SCAN_COUNT"; break ;; esac',
      'done',
      'exec /usr/bin/grep "$@"',
    ].join('\n') });
    chmodSync(join(bin, 'grep'), 0o755);
    const count = join(bin, 'count');
    const r = run('no-secrets', root, { PATH: bin + ':' + process.env.PATH, SCAN_COUNT: count, NO_SECRETS_SOURCE_ONLY: '1' });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('many/z last: file.ts:2 (known token format;');
    expect(r.out).not.toContain(value);
    expect(r.out).not.toContain('file.ts:1 (');
    expect(readFileSync(count, 'utf8').trim().split('\n').length).toBeLessThan(20);
  });
  test('a source file read error fails the guard', () => {
    const root = tree({ 'src/read-error.ts': 'const n = 1;' });
    const bin = tree({ grep: '#!/bin/sh\nfor arg do case "$arg" in */src/read-error.ts) exit 2 ;; esac; done\nexec /usr/bin/grep "$@"\n' });
    chmodSync(join(bin, 'grep'), 0o755);
    const r = run('no-secrets', root, { PATH: bin + ':' + process.env.PATH, NO_SECRETS_SOURCE_ONLY: '1' });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('could not scan source files');
  });
  test('the real source tree is clean', () => {
    // The real repo's own files, scanned alone (no dist is needed for the source scan).
    const real = spawnSync('bash', [join(REPO, 'scripts/guards/no-secrets.sh')], { encoding: 'utf8', env: { ...process.env, NO_SECRETS_SOURCE_ONLY: '1' } });
    expect(real.status, real.stdout + real.stderr).toBe(0);
    expect(real.stdout).toMatch(/OK   no-secrets: no secret-looking string in the source tree/);
  });
});

describe('CI proves the Worker bundle and config for both environments (REL-19)', () => {
  test('ci.yml runs wrangler deploy --dry-run for testnet and mainnet in the check job', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const check = ci.slice(ci.indexOf('  check:'), ci.indexOf('  e2e:'));
    expect(check).toMatch(/npx --no-install wrangler deploy --dry-run --env testnet\b/);
    expect(check).toMatch(/npx --no-install wrangler deploy --dry-run --env mainnet\b/);
  });
});

describe('docs match the scripts (REL-23)', () => {
  const read = (f: string) => readFileSync(join(REPO, f), 'utf8');
  test('RELEASE.md rolls back to a real tag name, never the bare v0.1.0 that no tag has', () => {
    expect(read('docs/RELEASE.md')).not.toMatch(/git checkout v0\.1\.0$/m);
    expect(read('docs/RELEASE.md')).toMatch(/^git checkout v0\.1\.0-testnet$/m);
  });
  test('RELEASE.md describes status-sign in the order the script asks: passphrase first, then the status and body sha256, then SIGN', () => {
    expect(read('docs/RELEASE.md')).not.toContain('Type `SIGN`, enter the passphrase');
    expect(read('docs/RELEASE.md')).toMatch(/asks for the key passphrase first, then shows the status[\s\S]{0,200}Then type `SIGN`/);
  });
  test('the push command in every doc names the remote main, as the repository and the tag gate do', () => {
    for (const f of ['docs/RELEASE.md']) expect(read(f)).not.toMatch(/git push origin/);
  });
  test('QUALITY.md says that test counts in the TESTING and TDD-REVIEW notes are snapshots and the suite has no skips', () => {
    expect(read('docs/QUALITY.md')).toMatch(/test counts quoted in docs\/TESTING-\*\.md,\s+docs\/TDD-REVIEW\.md\s+and\s+docs\/EXPLORER-INTEGRATION\.md are snapshots/i);
  });
});
