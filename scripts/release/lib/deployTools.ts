// The deploy tools of the GitHub testnet deploy job (DECISIONS 271, review of
// 2026-12-06 H1): that job installs wrangler and nothing else of the
// project's packages. scripts/release/deploy-tools/ holds a package.json and
// a package-lock.json that are DERIVED from the project's package-lock.json:
// the locked wrangler and every package it needs (dependencies, optional
// dependencies and peers), each entry with the same path, version, tarball
// URL and integrity as in package-lock.json, and the project's `overrides`
// for those packages (npm needs them to accept the same tree). So `npm ci --ignore-scripts`
// there installs exactly the wrangler the project tests and the Mac deploys
// with, every tarball checked against the same integrity, and no other
// package of the project.
//
// scripts/release/deploy-tools.mjs --write writes the files, --check compares
// the committed files with a fresh derivation (the deploy job runs it before
// installing, test/guards/deployTools.test.ts runs it in CI). Pure functions
// here; the files are read and written by the command line script.

export const DEPLOY_TOOLS_DIR = 'scripts/release/deploy-tools';
export const DEPLOY_TOOLS_NAME = 'polkapool-deploy-tools';
/** The one package the deploy job installs (its dependencies come with it). */
export const DEPLOY_TOOL = 'wrangler';

export interface LockEntry {
  version?: string;
  link?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  [field: string]: unknown;
}
export interface Lockfile { lockfileVersion?: number; packages?: Record<string, LockEntry>; [field: string]: unknown }

/** The folder a locked package path is installed inside ('' for the top level). */
export function parentPath(path: string): string {
  const at = path.lastIndexOf('node_modules/');
  return at <= 0 ? '' : path.slice(0, at - 1);
}

/** Where Node finds `name` from the package at `from`: its own node_modules, then each enclosing one. */
export function resolveLocked(packages: Record<string, LockEntry>, from: string, name: string): string | undefined {
  for (let base = from; ; base = parentPath(base)) {
    const candidate = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`;
    if (Object.prototype.hasOwnProperty.call(packages, candidate)) return candidate;
    if (base === '') return undefined;
  }
}

interface Edge { name: string; required: boolean }
function edgesOf(e: LockEntry): Edge[] {
  const meta = e.peerDependenciesMeta ?? {};
  return [
    ...Object.keys(e.dependencies ?? {}).map((name) => ({ name, required: true })),
    ...Object.keys(e.optionalDependencies ?? {}).map((name) => ({ name, required: false })),
    ...Object.keys(e.peerDependencies ?? {}).map((name) => ({ name, required: meta[name]?.optional !== true })),
  ];
}

/** The locked paths reachable from `start`; `requiredOnly` follows only the edges npm must install. */
function reach(packages: Record<string, LockEntry>, start: string, requiredOnly: boolean): Set<string> {
  const seen = new Set<string>([start]);
  const queue = [start];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    const entry = packages[path]!;
    if (entry.link === true) throw new Error(`${path} is a link in package-lock.json; the deploy tools take only registry packages`);
    for (const edge of edgesOf(entry)) {
      if (requiredOnly && !edge.required) continue;
      const to = resolveLocked(packages, path, edge.name);
      if (to === undefined) {
        if (edge.required) throw new Error(`${path} needs ${edge.name}, which package-lock.json does not lock where Node would find it`);
        continue;
      }
      if (!seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  return seen;
}

// npm's install flags describe the project's tree (dev, optional, peer); they are recomputed for the tools tree.
const FLAGS = new Set(['dev', 'devOptional', 'optional', 'peer']);

export interface DeployToolsFiles { packageJson: string; lock: string; version: string; packages: number }

/** The package name of a locked path: what follows its last node_modules/. */
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);

/**
 * Derives the deploy tools package.json and package-lock.json from the text of
 * the project's package-lock.json and package.json. Throws naming the problem
 * when the lockfile is not version 3, locks no wrangler, or does not lock a
 * needed package.
 */
export function deployToolsFiles(mainLockText: string, packageJsonText: string): DeployToolsFiles {
  const main = JSON.parse(mainLockText) as Lockfile;
  const project = JSON.parse(packageJsonText) as { overrides?: Record<string, unknown> };
  if (main.lockfileVersion !== 3) throw new Error(`package-lock.json is lockfileVersion ${String(main.lockfileVersion)}, not 3`);
  const packages = main.packages ?? {};
  const start = `node_modules/${DEPLOY_TOOL}`;
  const tool = packages[start];
  if (tool === undefined || typeof tool.version !== 'string') throw new Error(`package-lock.json locks no ${DEPLOY_TOOL} at ${start}`);
  const all = reach(packages, start, false);
  const required = reach(packages, start, true);
  const dependencies = { [DEPLOY_TOOL]: tool.version };
  const out: Record<string, LockEntry> = { '': { name: DEPLOY_TOOLS_NAME, dependencies } };
  for (const path of Object.keys(packages)) {
    if (!all.has(path)) continue;
    const entry: LockEntry = {};
    for (const [k, v] of Object.entries(packages[path]!)) if (!FLAGS.has(k)) entry[k] = v;
    if (!required.has(path)) entry.optional = true;
    out[path] = entry;
  }
  const description = 'The deploy tool of .github/workflows/deploy-testnet.yml and nothing else. Derived from the project package-lock.json by scripts/release/deploy-tools.mjs --write; do not edit (DECISIONS 271).';
  const names = new Set([...all].map(nameOf));
  const overrides = Object.fromEntries(Object.entries(project.overrides ?? {}).filter(([name]) => names.has(name)));
  const pkg = { name: DEPLOY_TOOLS_NAME, private: true, description, dependencies, ...(Object.keys(overrides).length > 0 ? { overrides } : {}) };
  const lock = { name: DEPLOY_TOOLS_NAME, lockfileVersion: 3, requires: true, packages: out };
  return { packageJson: `${JSON.stringify(pkg, null, 2)}\n`, lock: `${JSON.stringify(lock, null, 2)}\n`, version: tool.version, packages: all.size };
}
