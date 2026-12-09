// config-literals: every asset or token id, chain id, contract or gateway
// address and decimals value lives in src/config per network (mainnet will
// have different ones). Proved FAILING on a broken tree, with file, line and
// kind, before it is trusted; then passing on clean trees and the real one.
import { afterAll, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'polkapool-cfg-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), content); }
  return root;
}
function run(root?: string): { code: number; out: string } {
  const r = spawnSync('bash', [join(REPO, 'scripts/guards/config-literals.sh')], { encoding: 'utf8', env: { ...process.env, ...(root ? { GUARD_ROOT: root } : {}) } });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
const ADDR = '0x' + '9aa003594d59c62ee17a73a569fd7b1dbdbd71e1';

describe('config-literals', () => {
  test.each([
    ['the pool tUSDT id', "const usdt = { WithId: '777001' };", 'an asset or token id'],
    ['the bridged USDT asset 6', 'const id = assetId === 6;', 'an asset or token id'],
    ['an asset call with a literal id', 'await api.query.assets.asset(6);', 'an asset or token id'],
    ['PDEX asset 0 in a ternary', "const assetId = asset === 'PDEX' ? '0' : other;", 'an asset or token id'],
    ['the share token id', "const lp = '256008';", 'an asset or token id'],
    ['the Sepolia chain id', 'const dest = { Evm: 11155111 };', 'a chain id'],
    ['a chain id in hex', "if (id === '0xaa36a7') go();", 'a chain id'],
    ['any other chain id', 'const c = { chainId: 1 };', 'a chain id'],
    ['a contract address', `const host = '${ADDR}';`, 'a contract or gateway address'],
    ['a decimals literal', 'const native = { decimals: 18 };', 'a decimals value'],
    ['decimals passed to a formatter', 'const s = toDecimalString(v, incoming ? 18 : 12);', 'a decimals value'],
    ['decimals passed to a parser', 'const p = parseAmount(text, 12);', 'a decimals value'],
  ])('FAILS on %s, naming file, line and kind', (_name, line, kind) => {
    for (const file of ['src/features/x.ts', 'scripts/spikes/x.mjs', 'worker/x.ts']) {
      const r = run(tree({ [file]: `// header\n${line}\n` }));
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(`FAIL config-literals: ${file}:2: ${kind} is written here; read it from src/config (per network)`);
    }
  });
  test('passes in src/config, tests, e2e fixtures, docs and comment lines; 0 decimals (an integer count) is not a network value', () => {
    const r = run(tree({
      'src/config/networks.ts': `export const X = { WithId: '777001', chainId: 11155111, host: '${ADDR}', decimals: 6 };\n`,
      'test/unit/x.test.ts': "const usdt = { WithId: '777001' };\n", 'e2e/support/fakeNode.ts': 'const dest = { Evm: 11155111 };\n',
      'docs/TESTING-BRIDGE.md': `asset 777001 at ${ADDR}\n`, 'README.md': 'chainId: 11155111\n',
      'src/features/ok.ts': `// tUSDT is asset 777001 on testnet\n  * Sepolia 11155111 at ${ADDR}\n# assetId: 6\nconst shares = formatAmount(v, 0, { maxFrac: 0 });\nconst a = net.assets.USDT.assetsPalletId;\n`,
      'scripts/x.sh': '# chainId: 1\necho ok\n', 'public/logo.png': '777001',
    }));
    expect(r.code, r.out).toBe(0); expect(r.out).toMatch(/OK   config-literals/);
  });
  test('a 64-hex hash or a longer hex string is not an address', () => {
    const r = run(tree({ 'src/a.ts': `const h = '0x${'ab'.repeat(32)}'; const k = '0x${'cd'.repeat(21)}';\n` }));
    expect(r.code, r.out).toBe(0);
  });
  test('a tree with no source fails loudly', () => {
    const r = run(tree({ 'src/config/networks.ts': 'export {};\n' }));
    expect(r.code).toBe(1); expect(r.out).toMatch(/scanned zero files/);
  });
  test('the real tree passes, and run-all runs it', () => {
    const r = run(); expect(r.code, r.out).toBe(0); expect(r.out).toMatch(/OK   config-literals/);
    expect(spawnSync('bash', [join(REPO, 'scripts/guards/run-all.sh'), '--list'], { encoding: 'utf8' }).stdout.split('\n')).toContain('config-literals');
    expect(readFileSync(join(REPO, 'README.md'), 'utf8')).toMatch(/\| `config-literals` \|/);
  });
});
