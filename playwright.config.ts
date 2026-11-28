// Browser end-to-end suite (PRD NFR-17, NFR-21; LLD 9.3, 9.5). Separate from
// the unit suite: vitest only includes test/**, so nothing here runs in
// `npm test` or counts toward coverage. Run with `npm run test:e2e`; it needs
// Chromium (preinstalled in the CI image; locally: npx playwright install chromium).
// The app under test is a production build served by `vite preview`
// (e2e/support/globalSetup.ts) and the chain is an in-memory fake built on the
// committed spec 393 metadata, so no test needs a live chain or the internet.
import { defineConfig } from '@playwright/test';
import { E2E_PORT } from './e2e/support/constants.ts';
import type { FlowOptions } from './e2e/support/flowFixtures.ts';

export default defineConfig<Pick<FlowOptions, 'returnsSignedTransaction'>>({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/support/globalSetup.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // Test gap 2: the swap and pool flows again, with a wallet that hands back its own signed transaction.
    { name: 'chromium, wallet-made transactions', testMatch: 'flows.spec.ts', use: { browserName: 'chromium', returnsSignedTransaction: true } },
  ],
});
