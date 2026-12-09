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
    // All shipped application code is measured, including adapters and UI,
    // the pure release logic (status signing, manifest, headers), the pure
    // parts of the live bridge round trip script and the not-found Worker.
    // Declaration files contain no runtime code.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx', 'scripts/release/lib/**/*.ts', 'scripts/spikes/lib/**/*.ts', 'worker/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'text', 'json', 'json-summary', 'html'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
