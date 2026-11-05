// Release manifest (LLD 8.1, 8.3): sha256 of every file in dist plus one
// overall digest, the git commit and the network. Written to
// dist/release-manifest.json by scripts/release/postbuild.mjs, shown on the
// app's Status page, printed by deploy, and quoted in the release notes.
//
// The dist part of filesDigest can be recomputed with stock tools:
//   cd dist
//   find . -type f ! -name release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$f"; done | shasum -a 256
// that is, for the dist part: sha256 over the lines "<sha256 hex>  ./<path>\n", paths sorted
// bytewise, the manifest file itself left out (it cannot hash itself).
// This alone is NOT filesDigest; the full definition follows.
//
// The not-found Worker (worker/index.ts, imported worker/notFound.ts, and
// wrangler.jsonc, which names it as "main" and sets its compatibility flag)
// is deployed code that is not a file of dist. Its source is fingerprinted
// too: `workerFiles` lists the three files with their sha256, `workerDigest`
// is the sha256 of their lines, and filesDigest is the sha256 of the dist
// lines followed by those three lines (paths as shown, in this order):
//   { (cd dist && find . -type f ! -name release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$f"; done)
//     for f in worker/index.ts worker/notFound.ts wrangler.jsonc; do shasum -a 256 "./$f"; done; } | shasum -a 256
// (the second part run from the repository root). Changing any byte of the
// Worker changes filesDigest, so the release notes, the deploy summary and
// the Status page name one fingerprint for everything that is deployed.
// No timestamps anywhere, so two builds of one commit give the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MANIFEST_FILE = 'release-manifest.json';

export interface ManifestEntry { path: string; sha256: string; size: number }
export interface ReleaseManifest {
  v: 1;
  name: string;
  version: string;
  commit: string;
  network: string;
  algorithm: 'sha256';
  /** sha256 over the dist lines, then (when present) the Worker source lines. */
  filesDigest: string;
  /** The not-found Worker source (WORKER_SOURCES) with its sha256, and the sha256 of those lines. */
  workerFiles?: ManifestEntry[];
  workerDigest?: string;
  /** The software bill of materials (PRD NFR-10); its sha256 is also in `files`. */
  sbom?: { path: string; sha256: string; generator?: string };
  files: ManifestEntry[];
}
export interface BuildMeta { name: string; version: string; commit: string; network: string }

/** The source of the Worker, as repository paths, in the order filesDigest takes them. */
export const WORKER_SOURCES: readonly string[] = ['worker/index.ts', 'worker/notFound.ts', 'wrangler.jsonc'];

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function checkPath(p: string): void {
  if (p === '' || p.startsWith('/') || p.includes('\\') || p.split('/').some((s) => s === '' || s === '.' || s === '..') || /[\n\r]/.test(p)) {
    throw new Error(`unsafe path in release: ${JSON.stringify(p)}`);
  }
}

/** The exact text whose sha256 is filesDigest. */
export function digestInput(entries: readonly ManifestEntry[]): string {
  return entries.map((e) => `${e.sha256}  ./${e.path}\n`).join('');
}

function entriesOf(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>, skip?: string): ManifestEntry[] {
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  for (const f of files) {
    checkPath(f.path);
    if (f.path === skip) continue;
    if (seen.has(f.path)) throw new Error(`duplicate path in release: ${f.path}`);
    seen.add(f.path);
    entries.push({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length });
  }
  return entries.sort((a, b) => byteOrder(a.path, b.path));
}

/**
 * `sbomGenerator` (for example "npm 10.9") says which tool line wrote the SBOM bytes.
 * `workerSources` (readWorkerSources) are the source files of the not-found Worker.
 */
export function buildManifest(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>, meta: BuildMeta, sbomPath?: string, sbomGenerator?: string, workerSources?: ReadonlyArray<{ path: string; bytes: Uint8Array }>): ReleaseManifest {
  const entries = entriesOf(files, MANIFEST_FILE);
  if (entries.length === 0) throw new Error('nothing to put in the release manifest');
  const sbomEntry = sbomPath === undefined ? undefined : entries.find((e) => e.path === sbomPath);
  if (sbomPath !== undefined && !sbomEntry) throw new Error(`${sbomPath} is not in the release`);
  const workerFiles = workerSources === undefined ? undefined : entriesOf(workerSources);
  return {
    v: 1, name: meta.name, version: meta.version, commit: meta.commit, network: meta.network,
    algorithm: 'sha256', filesDigest: sha256Hex(digestInput(entries) + (workerFiles ? digestInput(workerFiles) : '')),
    ...(workerFiles ? { workerFiles, workerDigest: sha256Hex(digestInput(workerFiles)) } : {}),
    ...(sbomEntry ? { sbom: { path: sbomEntry.path, sha256: sbomEntry.sha256, ...(sbomGenerator ? { generator: sbomGenerator } : {}) } } : {}),
    files: entries,
  };
}

/** The Worker source files under `root` (the repository), in WORKER_SOURCES order. Throws naming a missing one. */
export function readWorkerSources(root: string): Array<{ path: string; bytes: Uint8Array }> {
  return WORKER_SOURCES.map((path) => {
    if (!existsSync(join(root, path))) throw new Error(`${path} is missing (the not-found Worker source is part of the release fingerprint)`);
    return { path, bytes: readFileSync(join(root, path)) };
  });
}

export function manifestText(m: ReleaseManifest): string {
  return `${JSON.stringify(m, null, 2)}\n`;
}

/** Every regular file under dir, as relative paths with "/". Symlinks are refused. */
export function readTree(dir: string): Array<{ path: string; bytes: Uint8Array }> {
  const out: Array<{ path: string; bytes: Uint8Array }> = [];
  const walk = (rel: string) => {
    const items = readdirSync(rel ? join(dir, rel) : dir, { withFileTypes: true }).sort((a, b) => byteOrder(a.name, b.name));
    for (const d of items) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) throw new Error(`symbolic link in release: ${r}`);
      if (d.isDirectory()) walk(r);
      else out.push({ path: r, bytes: readFileSync(join(dir, r)) });
    }
  };
  walk('');
  return out;
}
