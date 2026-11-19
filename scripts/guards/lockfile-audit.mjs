// Used by lockfile-audit.sh. Plain Node, no dependencies. Prints one
// "FAIL lockfile-audit: ..." line per problem and exits 1 if any (LLD 7.3,
// PRD NFR-10).
//
// 1. package.json: every dependency, devDependency and override is an exact
//    x.y.z version (no ^ ~ >= < * x latest, tags, URLs or git).
// 2. package-lock.json: lockfileVersion 3; every installed entry resolves from
//    https://registry.npmjs.org/ with a sha512 integrity, and the tarball URL
//    is exactly the one for the entry's own package name and version (a package
//    that resolves to another package's tarball is refused); link entries fail;
//    a name field that differs from the path name fails (no aliases).
// 3. Every dependency spec inside the resolved tree that is latest, *, x,
//    empty, an open >= without an upper bound, a URL, git or a tag, and that
//    names a package installed in the tree, is pinned by an override.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (root === undefined) {
  console.error('usage: lockfile-audit.mjs <repo root>');
  process.exit(2);
}
/** @type {string[]} */
const problems = [];
/** @param {string} m */
const fail = (m) => problems.push(m);
const EXACT = /^\d+\.\d+\.\d+$/;

const pkgPath = join(root, 'package.json');
const lockPath = join(root, 'package-lock.json');
if (!existsSync(pkgPath)) fail('package.json not found');
if (!existsSync(lockPath)) fail('package-lock.json not found; it must be committed (npm ci needs it)');
if (problems.length) finish();

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides']) {
  for (const [name, spec] of Object.entries(pkg[field] || {})) {
    if (typeof spec !== 'string' || !EXACT.test(spec)) fail(`package.json ${field}.${name} is "${JSON.stringify(spec)}"; pin an exact x.y.z version`);
  }
}

if (lock.lockfileVersion !== 3) fail(`package-lock.json lockfileVersion is ${lock.lockfileVersion}; expected 3 (npm 10)`);
const packages = lock.packages || {};
for (const [path, e] of Object.entries(packages)) {
  if (path === '') continue;
  if (e.link) { fail(`${path} is a link to ${e.resolved}; links are not allowed`); continue; }
  if (typeof e.resolved !== 'string' || !e.resolved.startsWith('https://registry.npmjs.org/')) fail(`${path} resolves from ${e.resolved}; only https://registry.npmjs.org/ is allowed`);
  else {
    // The name npm ci installs under is the path, whatever the name field says;
    // a name field that differs would put another package's tarball there
    // (review S3 M1). Aliases (npm:<name>@<version>) are not used and not allowed.
    const name = path.split('node_modules/').pop() ?? path;
    if (e.name !== undefined && e.name !== name) fail(`${path} has "name": ${JSON.stringify(e.name)}, but its path installs it as ${name}; npm ci would put another package's tarball there (aliases are not allowed)`);
    const expected = `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${e.version}.tgz`;
    if (e.resolved !== expected) fail(`${path} resolves to ${e.resolved}, expected ${expected}`);
  }
  if (typeof e.integrity !== 'string' || !e.integrity.startsWith('sha512-')) fail(`${path} has no sha512 integrity`);
}

const overrides = pkg.overrides || {};
/** @param {string} s */
const loose = (s) => /^(latest|next|\*|x|X)?$/.test(s) || /^>=?\s*[^<\s|]*$/.test(s) || /:\/\/|^git|^file:|^github:|^link:/.test(s) || /^[a-z][a-z-]*$/i.test(s);
/** @param {string} name */
const installed = (name) => Object.keys(packages).some((p) => p === `node_modules/${name}` || p.endsWith(`/node_modules/${name}`));
let skippedAbsent = 0;
for (const [path, e] of Object.entries(packages)) {
  if (path === '') continue;
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(e[field] || {})) {
      if (!loose(String(spec))) continue;
      if (!installed(name)) { skippedAbsent++; continue; }
      if (!Object.prototype.hasOwnProperty.call(overrides, name)) fail(`${path} ${field} "${name}": "${spec}" is unpinned and ${name} is in the tree; add "${name}" to package.json overrides with an exact version`);
    }
  }
}

finish();
/** @returns {never} */
function finish() {
  for (const p of problems) console.log(`FAIL lockfile-audit: ${p}`);
  if (problems.length) {
    console.log(`FAIL lockfile-audit: ${problems.length} problem(s). Pin exactly, then run npm install --ignore-scripts and commit the lockfile.`);
    process.exit(1);
  }
  console.log(`OK   lockfile-audit: ${Object.keys(packages).length - 1} locked packages from the npm registry with sha512; every loose spec in the tree is pinned by an override (${skippedAbsent} loose optional peer spec(s) name packages not installed)`);
  process.exit(0);
}
