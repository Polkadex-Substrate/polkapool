// Compares the installed tree with package-lock.json (audit REL-9). Plain
// Node, no dependencies. Called by build.sh and repro-check.sh (so by the
// deploy) before any build, because a stale or locally patched node_modules
// (after a branch switch, a dependabot checkout, a debugging edit) would be
// bundled while the SBOM, which is read from the lockfile, would not say so.
//
//   node scripts/release/lib/node-modules-check.mjs [project-root]
//
// Checks: every non-optional locked package is installed at the locked
// version, tarball URL and integrity (node_modules/.package-lock.json, which
// npm writes on install); each installed package.json says the locked version;
// nothing is installed that the lockfile does not list. Optional packages for
// other platforms may be absent. The limit: it cannot see an edit inside a
// package that keeps its version. The sure way is a fresh `npm ci --ignore-scripts`
// right before the release build (docs/RELEASE.md). Prints one
// "FAIL node-modules: ..." line per problem and exits 1 if any.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? process.cwd();
/** @type {string[]} */
const problems = [];
/** @param {string} m */
const fail = (m) => problems.push(m);
/** @param {string} file @returns {any} parsed JSON, or null when missing or invalid */
const read = (file) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
};

const lockPath = join(root, 'package-lock.json');
const hiddenPath = join(root, 'node_modules', '.package-lock.json');
const lock = existsSync(lockPath) ? read(lockPath) : null;
const hidden = existsSync(hiddenPath) ? read(hiddenPath) : null;
if (!lock) fail('package-lock.json not found or unreadable');
if (!hidden) fail('node_modules/.package-lock.json not found or unreadable: node_modules was not made by npm ci');

if (lock && hidden) {
  const want = lock.packages ?? {};
  const have = hidden.packages ?? {};
  for (const [path, e] of Object.entries(want)) {
    if (path === '') continue;
    const h = have[path];
    if (!h) {
      if (e.optional || e.os || e.cpu) continue;
      fail(`${path} is in package-lock.json but not installed`);
      continue;
    }
    if (h.version !== e.version) fail(`${path} is version ${h.version} in node_modules but ${e.version} in package-lock.json`);
    if (h.resolved !== e.resolved) fail(`${path} resolved differs from package-lock.json`);
    if (h.integrity !== e.integrity) fail(`${path} integrity differs from package-lock.json`);
    if (e.link) continue;
    const manifest = join(root, path, 'package.json');
    const installed = existsSync(manifest) ? read(manifest) : null;
    if (!installed) fail(`${path}/package.json is missing or unreadable`);
    else if (installed.version !== e.version) fail(`${path}/package.json says ${installed.version} but package-lock.json says ${e.version}`);
  }
  for (const path of Object.keys(have)) {
    if (!(path in want)) fail(`${path} is installed but not in package-lock.json`);
  }
}

if (problems.length) {
  for (const p of problems) console.log(`FAIL node-modules: ${p}`);
  console.log(`FAIL node-modules: ${problems.length} problem(s). Run npm ci --ignore-scripts and try again.`);
  process.exit(1);
}
console.log(`OK   node-modules: the installed tree matches package-lock.json (${Object.keys(lock.packages ?? {}).length - 1} locked packages)`);
