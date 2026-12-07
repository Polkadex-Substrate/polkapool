// Writes or checks scripts/release/deploy-tools/ (package.json,
// package-lock.json, .npmrc): wrangler and what it needs, derived from the
// project's package-lock.json (scripts/release/lib/deployTools.ts, DECISIONS
// 271). Plain Node and the project's own code; no package is loaded.
//
//   node --no-warnings --experimental-strip-types scripts/release/deploy-tools.mjs --check
//   node --no-warnings --experimental-strip-types scripts/release/deploy-tools.mjs --write
//
// --check exits 1 with one FAIL line per file that differs from a fresh
// derivation (after a wrangler bump in package-lock.json: run --write and
// commit). The GitHub deploy job runs --check before it installs anything.
// DEPLOY_TOOLS_ROOT (tests only) names another project root.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEPLOY_TOOLS_DIR, deployToolsFiles } from './lib/deployTools.ts';

const root = process.env.DEPLOY_TOOLS_ROOT ? resolve(process.env.DEPLOY_TOOLS_ROOT) : fileURLToPath(new URL('../../', import.meta.url));
const mode = process.argv[2];
if (process.argv.length !== 3 || (mode !== '--check' && mode !== '--write')) {
  console.log('usage: node --experimental-strip-types scripts/release/deploy-tools.mjs --check|--write');
  process.exit(1);
}
let files;
try {
  files = deployToolsFiles(readFileSync(join(root, 'package-lock.json'), 'utf8'), readFileSync(join(root, 'package.json'), 'utf8'));
} catch (e) {
  console.log(`FAIL deploy-tools: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
const want = {
  'package.json': files.packageJson,
  'package-lock.json': files.lock,
  // The same npm settings as the project (ignore-scripts, the registry, exact versions).
  '.npmrc': readFileSync(join(root, '.npmrc'), 'utf8'),
};
const dir = join(root, DEPLOY_TOOLS_DIR);
if (mode === '--write') {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(want)) writeFileSync(join(dir, name), text);
  console.log(`OK   deploy-tools: wrote ${DEPLOY_TOOLS_DIR} (wrangler ${files.version}, ${files.packages} locked packages)`);
  process.exit(0);
}
let bad = 0;
for (const [name, text] of Object.entries(want)) {
  const path = join(dir, name);
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
    console.log(`FAIL deploy-tools: ${DEPLOY_TOOLS_DIR}/${name} is not what package-lock.json gives; run node --experimental-strip-types scripts/release/deploy-tools.mjs --write and commit`);
    bad++;
  }
}
if (bad > 0) process.exit(1);
console.log(`OK   deploy-tools: ${DEPLOY_TOOLS_DIR} is wrangler ${files.version} and what it needs (${files.packages} locked packages), each with the version, tarball and integrity of package-lock.json`);
