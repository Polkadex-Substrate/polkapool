// Software bill of materials for a release (PRD NFR-10). CycloneDX 1.5 JSON
// from `npm sbom --package-lock-only`: it reads package-lock.json only, so it
// needs no installed tree, no network and no new dependency, and it lists
// exactly what `npm ci` installs (the sha512 of every tarball is in it).
//
// npm adds a random serialNumber, a timestamp and its own version on every
// run, and names the root after the checkout folder. Those are removed or set
// from package.json, and lists are sorted, so two builds of one commit give
// the same bytes (scripts/release/repro-check.sh) and the manifest can carry
// the file's hash. Everything dropped is available from npm itself; nothing a
// reader needs to audit the dependency set is lost.
//
// The bill covers the whole lockfile, build tools included: components with
// property cdx:npm:package:development=true are not in the shipped bundle.
//
// What npm writes (specVersion, the field set) follows the npm release, not
// the lockfile, so the bytes are reproducible only on one npm line. That line
// is package.json engines.npm (the npm Node 22 ships); generateSbom refuses
// any other before it runs, and the manifest records it (DECISIONS 105).

import { execFileSync } from 'node:child_process';

export const SBOM_FILE = 'sbom.cdx.json';

type Json = Record<string, unknown>;

const refuse = (why: string): never => {
  throw new Error(`not a CycloneDX bill of materials with components: ${why}`);
};

function sortedBy<T>(items: readonly T[], key: (t: T) => string): T[] {
  return [...items].sort((a, b) => {
    const x = key(a), y = key(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** The same bill without anything that varies between runs or machines. */
export function normalizeSbom(raw: unknown, packageName: string): Json {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return refuse('not an object');
  const bom = raw as Json;
  if (bom.bomFormat !== 'CycloneDX') return refuse('bomFormat is not CycloneDX');
  const meta = bom.metadata as Json | undefined;
  const root = meta?.component as Json | undefined;
  if (!meta || typeof meta !== 'object' || !root || typeof root !== 'object') return refuse('metadata.component is missing');
  if (!Array.isArray(bom.components)) return refuse('components is not a list');
  const components = (bom.components as Json[]).map((c) => {
    if (typeof c['bom-ref'] !== 'string') return refuse('a component has no bom-ref');
    return c;
  });
  const dependencies = ((bom.dependencies ?? []) as Json[]).map((d) => {
    if (typeof d.ref !== 'string') return refuse('a dependency entry has no ref');
    return Array.isArray(d.dependsOn) ? { ...d, dependsOn: [...(d.dependsOn as string[])].sort() } : d;
  });
  const { serialNumber: _serial, ...rest } = bom;
  const { timestamp: _time, tools: _tools, ...metaRest } = meta;
  void _serial; void _time; void _tools;
  return {
    ...rest,
    metadata: { ...metaRest, component: { ...root, name: packageName } },
    components: sortedBy(components, (c) => c['bom-ref'] as string),
    dependencies: sortedBy(dependencies, (d) => d.ref as string),
  };
}

/** The npm minor line ("10.9") from an engines.npm range of exactly the form ">=A.B.0 <A.(B+1).0". */
export function sbomNpmLine(range: unknown): string {
  const m = typeof range === 'string' ? /^>=(\d+)\.(\d+)\.0 <(\d+)\.(\d+)\.0$/.exec(range) : null;
  if (!m || m[1] !== m[3] || Number(m[4]) !== Number(m[2]) + 1) {
    throw new Error(`package.json engines.npm must name one npm minor line, like ">=10.9.0 <10.10.0"; got ${JSON.stringify(range)}`);
  }
  return `${m[1]}.${m[2]}`;
}

/** Refuses an npm whose major.minor is not `line`: another npm writes other SBOM bytes, so another release hash. */
export function checkSbomNpm(version: string, line: string): void {
  const v = version.trim();
  if (!v.startsWith(`${line}.`) || !/^\d+\.\d+\.\d+/.test(v)) {
    throw new Error(`the SBOM is made with npm ${line} (package.json engines.npm) and this npm is ${v}; another npm writes different SBOM bytes, so the manifest and the CID would differ. Use the npm that ships with Node 22, or run: npm install -g npm@${line}`);
  }
}

function runNpm(root: string, args: string[]): string {
  return execFileSync('npm', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

/**
 * Runs npm in `root` and returns the normalised bill as file text. Refuses an
 * npm that is not on `line` (from sbomNpmLine). Throws with npm's own message.
 */
export function generateSbom(root: string, packageName: string, line: string): string {
  let out: string;
  try {
    checkSbomNpm(runNpm(root, ['--version']), line);
    out = runNpm(root, ['sbom', '--sbom-format', 'cyclonedx', '--package-lock-only']);
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('the SBOM is made with')) throw e;
    const err = e as { stderr?: string; message: string };
    throw new Error(`npm sbom failed: ${(err.stderr || err.message).trim().split('\n').slice(0, 3).join(' | ')}`);
  }
  return `${JSON.stringify(normalizeSbom(JSON.parse(out), packageName), null, 2)}\n`;
}
