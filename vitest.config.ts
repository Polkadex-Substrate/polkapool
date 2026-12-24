import { defineConfig } from 'vitest/config';

/**
 * MONEY code (AGENTS.md, The three levels): it builds, signs, submits, tracks or interprets transactions, or holds
 * amounts, limits, wallets, sessions or release checks. Each path needs 100% coverage of its own. AGENTS.md has the
 * same list, and test/guards/coverageLevels.test.ts compares them.
 */
export const MONEY = [
  'src/core/**',
  'src/wallets/**',
  'src/chain/**',
  'src/bridge/**',
  'src/config/**',
  'worker/**',
  'scripts/release/lib/**',
  'scripts/spikes/lib/**',
  'src/features/swap/**',
  'src/features/pool/**',
  'src/features/bridge/**',
  'src/features/activity/ActivityPage.tsx',
  'src/features/activity/filter.ts',
  'src/features/activity/recheck.ts',
  'src/features/activity/store.ts',
  'src/features/status/direction.ts',
  'src/ui/AppServices.tsx',
  'src/ui/ProtectionSettings.tsx',
  'src/ui/TxProgress.tsx',
  'src/ui/WalletBalances.tsx',
  'src/ui/WalletMenu.tsx',
  'src/ui/environment.ts',
  'src/ui/explorerLinks.ts',
  'src/ui/factories.ts',
  'src/App.tsx',
  'src/main.tsx',
] as const;
const FULL = { lines: 100, functions: 100, branches: 100, statements: 100 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'test/**/*.test.js'],
    environment: 'node',
    // Each file in its own process: the explorer's stock-library test must
    // run without the prototype fixes another file installs.
    pool: 'forks',
    isolate: true,
    testTimeout: 30_000,
    // All shipped application code is measured, including adapters and UI,
    // the pure release logic (status signing, manifest, headers), the pure
    // parts of the live bridge round trip script and the not-found Worker.
    // Declaration files contain no runtime code.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx', 'scripts/release/lib/**/*.ts', 'scripts/spikes/lib/**/*.ts', 'worker/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'text', 'json', 'json-summary', 'html'],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90, ...Object.fromEntries(MONEY.map((path) => [path, FULL])) },
    },
  },
});
