// Builds a production-shaped copy of the app for the e2e run, in a temp folder:
// the same sources, the same vite build, the same postbuild (headers, manifest,
// SBOM), with ONE difference, the three status public keys, which are
// throwaway test keys made for this run. The repository's own
// src/config/statusKeys.ts is never touched; its configured public keys stay
// intact. Test keys never reach dist/ of a release, and the private
// halves exist only in the memory of the test run. Without this variant the
// signed-status cases could not be tested: a build with empty keys keeps new
// swaps off whatever the status file says.
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';

export interface Variant {
  root: string;
  distDir: string;
  publicKeys: [string, string, string];
  /** Throwaway test private keys (PEM), same order as publicKeys. Never written to disk. */
  pems: [string, string, string];
}

const SLOT_LINE = /^([ \t]*)'polkadex-testnet': Object\.freeze\(\['(?:0x[0-9a-fA-F]{64})?', '(?:0x[0-9a-fA-F]{64})?', '(?:0x[0-9a-fA-F]{64})?'\] as const\),/gm;

export function patchStatusKeys(source: string, keys: readonly string[]): string {
  if (keys.length !== 3) throw new Error('three status keys are needed');
  if ([...source.matchAll(SLOT_LINE)].length !== 1) {
    throw new Error('src/config/statusKeys.ts no longer has exactly one polkadex-testnet slot line; update e2e/support/buildVariant.ts');
  }
  return source.replace(SLOT_LINE, `$1'polkadex-testnet': Object.freeze([${keys.map((k) => `'${k}'`).join(', ')}] as const),`);
}

function run(nodeArgs: string[], cwd: string, env: Record<string, string>): void {
  try {
    execFileSync(process.execPath, nodeArgs, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    throw new Error(`e2e variant build step failed (node ${nodeArgs.join(' ')}):\n${err.stdout ?? ''}${err.stderr ?? ''}`);
  }
}

export function buildVariant(repoRoot: string, workDir: string, commit: string): Variant {
  const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
  const publicKeys = pairs.map((p) => p.publicKey) as Variant['publicKeys'];
  const pems = pairs.map((p) => p.pem) as Variant['pems'];

  const root = join(workDir, 'app');
  mkdirSync(root, { recursive: true });
  for (const f of ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts']) cpSync(join(repoRoot, f), join(root, f));
  cpSync(join(repoRoot, 'src'), join(root, 'src'), { recursive: true });
  if (existsSync(join(repoRoot, 'public'))) cpSync(join(repoRoot, 'public'), join(root, 'public'), { recursive: true });
  // The link-preview images: the build ships this network's set as og/<tab>.png (issue #187, src/ui/shareLinks.ts).
  cpSync(join(repoRoot, 'og'), join(root, 'og'), { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  cpSync(join(repoRoot, 'scripts/release'), join(root, 'scripts/release'), { recursive: true });
  // postbuild fingerprints the not-found Worker source (scripts/release/lib/manifest.ts WORKER_SOURCES), so the copy needs it.
  cpSync(join(repoRoot, 'worker'), join(root, 'worker'), { recursive: true });
  cpSync(join(repoRoot, 'wrangler.jsonc'), join(root, 'wrangler.jsonc'));
  symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'dir');

  const keysFile = join(root, 'src/config/statusKeys.ts');
  writeFileSync(keysFile, patchStatusKeys(readFileSync(keysFile, 'utf8'), publicKeys));

  const env = { NODE_ENV: 'production', NETWORK: 'polkadex-testnet', APP_COMMIT: commit };
  run([join(repoRoot, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'production'], root, env);
  run(['--no-warnings', '--experimental-strip-types', 'scripts/release/postbuild.mjs'], root, env);
  return { root, distDir: join(root, 'dist'), publicKeys, pems };
}
