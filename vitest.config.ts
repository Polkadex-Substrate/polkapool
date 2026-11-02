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
    // All shipped application code is measured, including adapters and UI.
    // Declaration files contain no runtime code.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'text', 'json', 'json-summary', 'html'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
