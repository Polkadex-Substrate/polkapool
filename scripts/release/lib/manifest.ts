// Release manifest (LLD 8.1, 8.3): sha256 of every file in dist plus one
// overall digest, the git commit and the network. Written to
// dist/release-manifest.json by scripts/release/postbuild.mjs, shown on the
// app's Status page, printed by deploy, and quoted in the release notes.
//
// filesDigest is defined so anyone can recompute it with stock tools:
//   cd dist
//   find . -type f ! -name release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$f"; done | shasum -a 256
// that is: sha256 over the lines "<sha256 hex>  ./<path>\n", paths sorted
// bytewise, the manifest file itself left out (it cannot hash itself).
// No timestamps anywhere, so two builds of one commit give the same bytes.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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
  filesDigest: string;
  /** The software bill of materials (PRD NFR-10); its sha256 is also in `files`. */
  sbom?: { path: string; sha256: string; generator?: string };
  files: ManifestEntry[];
}
export interface BuildMeta { name: string; version: string; commit: string; network: string }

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

/** `sbomGenerator` (for example "npm 10.9") says which tool line wrote the SBOM bytes. */
export function buildManifest(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>, meta: BuildMeta, sbomPath?: string, sbomGenerator?: string): ReleaseManifest {
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  for (const f of files) {
    checkPath(f.path);
    if (f.path === MANIFEST_FILE) continue;
    if (seen.has(f.path)) throw new Error(`duplicate path in release: ${f.path}`);
    seen.add(f.path);
    entries.push({ path: f.path, sha256: sha256Hex(f.bytes), size: f.bytes.length });
  }
  if (entries.length === 0) throw new Error('nothing to put in the release manifest');
  entries.sort((a, b) => byteOrder(a.path, b.path));
  const sbomEntry = sbomPath === undefined ? undefined : entries.find((e) => e.path === sbomPath);
  if (sbomPath !== undefined && !sbomEntry) throw new Error(`${sbomPath} is not in the release`);
  return {
    v: 1, name: meta.name, version: meta.version, commit: meta.commit, network: meta.network,
    algorithm: 'sha256', filesDigest: sha256Hex(digestInput(entries)),
    ...(sbomEntry ? { sbom: { path: sbomEntry.path, sha256: sbomEntry.sha256, ...(sbomGenerator ? { generator: sbomGenerator } : {}) } } : {}),
    files: entries,
  };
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
