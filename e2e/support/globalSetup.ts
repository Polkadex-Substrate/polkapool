// Runs once before the e2e tests: builds the production-shaped variant with
// throwaway status keys and serves it with `vite preview`. The test keys are
// handed to the workers through the environment (memory only, never a file).
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVariant } from './buildVariant.ts';
import { startPreview } from './preview.ts';
import { E2E_PORT, PEMS_ENV } from './constants.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

function commit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const work = join(root, 'test-results', 'e2e-variant');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const variant = buildVariant(root, work, commit());
  process.env[PEMS_ENV] = JSON.stringify(variant.pems);
  const preview = await startPreview(root, variant.root, variant.distDir, E2E_PORT);
  return async () => {
    await preview.stop();
    rmSync(work, { recursive: true, force: true });
  };
}
