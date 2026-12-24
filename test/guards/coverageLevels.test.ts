// Testing matches risk (CEO, 24 Dec 2026; AGENTS.md). MONEY code keeps 100% coverage, everything together at least 90%.
// The list of MONEY paths lives in vitest.config.ts and AGENTS.md, and the two must agree.
import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { describe, expect, test } from 'vitest';
import config, * as exported from '../../vitest.config.ts';

const FULL = { lines: 100, functions: 100, branches: 100, statements: 100 };
const money = (exported as unknown as { MONEY?: readonly string[] }).MONEY ?? [];
const coverage = (config as unknown as { test: { coverage: { include: string[]; exclude: string[]; thresholds: Record<string, unknown> } } }).test.coverage;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const measured = ['src', 'worker', 'scripts/release/lib', 'scripts/spikes/lib'].flatMap(files)
  .filter((f) => coverage.include.some((g) => matchesGlob(f, g)) && !coverage.exclude.some((g) => matchesGlob(f, g)));
const isMoney = (f: string) => money.some((g) => matchesGlob(f, g));

describe('coverage by level', () => {
  test('all measured code together needs 90%, and every MONEY path 100% of its own', () => {
    const { lines, functions, branches, statements, ...paths } = coverage.thresholds;
    expect({ lines, functions, branches, statements }).toEqual({ lines: 90, functions: 90, branches: 90, statements: 90 });
    expect(money.length).toBeGreaterThan(0);
    expect(paths).toEqual(Object.fromEntries(money.map((g) => [g, FULL])));
  });
  test('a MONEY path that matches no file would check nothing, so none may', () => {
    expect(money.length).toBeGreaterThan(0);
    expect(money.filter((g) => !measured.some((f) => matchesGlob(f, g)))).toEqual([]);
  });
  test('nothing leaves the measurement: the same files are measured as before', () => {
    expect(coverage.include).toEqual(['src/**/*.ts', 'src/**/*.tsx', 'scripts/release/lib/**/*.ts', 'scripts/spikes/lib/**/*.ts', 'worker/**/*.ts']);
    expect(coverage.exclude).toEqual(['src/**/*.d.ts']);
  });
  test.each(['src/core/', 'src/wallets/', 'src/chain/', 'src/bridge/', 'src/config/', 'worker/', 'scripts/release/lib/', 'scripts/spikes/lib/',
    'src/features/swap/', 'src/features/pool/', 'src/features/bridge/'])('every measured file under %s is MONEY', (dir) => {
    const inside = measured.filter((f) => f.startsWith(dir));
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.filter((f) => !isMoney(f))).toEqual([]);
  });
  test.each(['src/features/activity/ActivityPage.tsx', 'src/features/activity/recheck.ts', 'src/features/activity/store.ts', 'src/ui/AppServices.tsx', 'src/ui/factories.ts',
    'src/ui/ProtectionSettings.tsx', 'src/ui/WalletMenu.tsx', 'src/ui/WalletBalances.tsx', 'src/ui/TxProgress.tsx', 'src/ui/explorerLinks.ts', 'src/ui/environment.ts',
    'src/features/activity/filter.ts', 'src/features/status/direction.ts', 'src/App.tsx', 'src/main.tsx'])('%s is MONEY: it tracks or shows transactions or balances, wires the session and its gates, or picks the wallet', (f) => {
    expect(measured).toContain(f); expect(isMoney(f)).toBe(true);
  });
  // Reads the code, so a new file that reaches a wallet or a transaction cannot stay outside the list.
  test('a file that signs, sends, tracks a transaction or holds a wallet session is MONEY, wherever it is', () => {
    const touches = /\bsignPayload\b|\bsignRaw\b|\bsignAndSend\b|eth_sendTransaction|\bsession\.(?:send|verify|estimateFee)\b|\bbeforeWallet\b|\btxStep\b|new (?:Swap|Pool|Move|Wallet)Controller\b/;
    const found = measured.filter((f) => touches.test(readFileSync(f, 'utf8')));
    expect(found.length).toBeGreaterThan(5);
    expect(found.filter((f) => !isMoney(f))).toEqual([]);
  });
  test('a file that imports amounts, transactions, the chain or wallets is MONEY, or named here as display only', () => {
    // StatusPage shows which operations the gate allows; it decides nothing.
    const displayOnly = ['src/features/status/StatusPage.tsx'];
    const imports = /^import (?!type\b)[^;]*from '(?:\.\.?\/)+(?:core\/(?:amounts|amm|fees|lifecycle|pool|bridge|tx|swap|quotes)|chain|wallets)\//m;
    const found = measured.filter((f) => f.startsWith('src/') && !isMoney(f) && imports.test(readFileSync(f, 'utf8')));
    expect(found).toEqual(displayOnly);
  });
  test('AGENTS.md lists exactly these paths', () => {
    const list = readFileSync('AGENTS.md', 'utf8').split('<!-- money-paths -->')[1]?.split('<!-- /money-paths -->')[0] ?? '';
    expect([...list.matchAll(/^- `([^`]+)`/gm)].map((m) => m[1])).toEqual([...money]);
    expect(money.length).toBeGreaterThan(0);
  });
});

describe('the written rules', () => {
  const agents = readFileSync('AGENTS.md', 'utf8').replace(/\s+/g, ' ');
  test('three levels, the highest one wins, and the level is in the pull request', () => {
    for (const level of ['MONEY', 'NORMAL', 'LIGHT']) expect(agents).toContain(`**${level}**`);
    expect(agents).toMatch(/highest level touched sets the level/i);
    expect(agents).toMatch(/level and a one-line reason in every pull request/i);
    expect(agents).toMatch(/never delete, skip or weaken/i);
    expect(agents).toMatch(/failing test first/i);
  });
  test('the other guides point at the levels and no longer ask for strict TDD on every change', () => {
    for (const f of ['STARTUP.md', 'docs/cto/DEVELOPMENT-PROCESS.md', 'docs/cto/README.md', 'docs/MAINTAINER-GUIDE.md', 'README.md']) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).toMatch(/\bMONEY\b/); expect(text, f).toContain('AGENTS.md');
    }
    expect(readFileSync('README.md', 'utf8')).not.toContain('Changes follow test-driven development');
    expect(agents).not.toContain('The user requires strict test-driven development.');
  });
});
