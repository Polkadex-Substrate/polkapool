// The e2e wallet's key must never ship. Three proofs: nothing in src/ imports
// from e2e/ or test/ (the only road into a build); a REAL production build
// with the e2e signer planted in src/main.tsx is failed by guard
// no-test-signer, which names the bundle file and the marker (the planted
// defect); and the same build without the plant passes that guard.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_WALLET_URI, TEST_SIGNER_MARKER } from '../../e2e/support/wallet.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });
}

/** A production build of the current sources in a temp folder, optionally with one line appended to src/main.tsx. */
function build(plant: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-leak-'));
  made.push(root);
  for (const f of ['index.html', 'package.json', 'tsconfig.json', 'vite.config.ts']) cpSync(join(REPO, f), join(root, f));
  // og: the link-preview images the build ships (issue #187).
  for (const d of ['src', 'e2e', 'public', 'og']) if (existsSync(join(REPO, d))) cpSync(join(REPO, d), join(root, d), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'), 'dir');
  if (plant) writeFileSync(join(root, 'src/main.tsx'), `${readFileSync(join(root, 'src/main.tsx'), 'utf8')}\n${plant}\n`);
  execFileSync(process.execPath, [join(REPO, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'production', '--logLevel', 'error'], {
    cwd: root, env: { ...process.env, NODE_ENV: 'production', NETWORK: 'polkadex-testnet', APP_COMMIT: 'leaktest' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return root;
}

function guard(root: string): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards/no-test-signer.sh')], { encoding: 'utf8', env: { ...process.env, GUARD_ROOT: root } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

describe('the e2e wallet key cannot reach a production build unnoticed', () => {
  test('the key carries the marker the guard looks for, and the guard still looks for it', () => {
    expect(E2E_WALLET_URI).toContain(TEST_SIGNER_MARKER);
    expect(readFileSync(join(REPO, 'scripts/guards/no-test-signer.sh'), 'utf8')).toMatch(new RegExp(`MARKERS='[^']*${TEST_SIGNER_MARKER}`));
  });

  test('nothing in src/ imports from e2e/ or test/', () => {
    const offenders: string[] = [];
    for (const f of files(join(REPO, 'src')).filter((p) => /\.(ts|tsx)$/.test(p))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/(?:import|from)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        if (/(^|\/)(e2e|test)\//.test(m[1]!)) offenders.push(`${relative(REPO, f)}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('planted defect: the e2e signer imported into src/main.tsx is FAILED by no-test-signer, naming the bundle file and the marker', () => {
    const root = build("import { e2eWallet } from '../e2e/support/wallet.ts';\n(globalThis as unknown as { leak?: unknown }).leak = e2eWallet;");
    const bundles = files(join(root, 'dist/assets')).filter((p) => p.endsWith('.js'));
    expect(bundles.some((p) => readFileSync(p, 'utf8').includes(E2E_WALLET_URI))).toBe(true); // the defect really is in the build
    const r = guard(root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`FAIL no-test-signer: dist/assets/[^:]+\\.js:\\d+:${TEST_SIGNER_MARKER}`));
    expect(r.out).toMatch(/Remove the test signer from shipped code\./);
  }, 180_000);

  test('control: the same build without the plant passes the guard and holds no trace of the e2e key', () => {
    const root = build(null);
    const all = files(join(root, 'dist')).map((p) => readFileSync(p, 'utf8')).join('\n');
    expect(all).not.toContain(E2E_WALLET_URI);
    expect(all).not.toContain('__polkapoolE2eSign');
    const r = guard(root);
    expect(r.out).toMatch(/^OK {3}no-test-signer:/m);
    expect(r.code).toBe(0);
  }, 180_000);
});

