import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'test/**/*.test.js'],
    environment: 'node',
    // Each file in its own process: the explorer's stock-library test must
    // run without the prototype fixes another file installs.
    pool: 'forks',
    isolate: true,
    testTimeout: 30_000,
    // `npm run test:coverage` (part of `npm run check`): src/core must stay at
    // 100% (PRD NFR-19, LLD 9.6).
    coverage: {
      provider: 'v8',
      include: ['src/core/**/*.ts'],
      reporter: ['text-summary', 'text'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
