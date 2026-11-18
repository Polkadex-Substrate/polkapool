// What the Status page shows about the release it was served from (LLD 10,
// 8.3). dist/release-manifest.json is written after the build and cannot be
// inside the bundle it describes, so the page reads it at run time and
// compares its commit with the commit compiled into the running code.
// Import-free; the read is done by chain/releaseInfo.ts.

export interface ReleaseInfo { commit: string; network: string; filesDigest: string }

/** Reads the manifest; resolves null when it is not available. */
export type ReleaseLoader = (signal: AbortSignal) => Promise<ReleaseInfo | null>;

export type ReleaseView =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'match'; filesDigest: string }
  | { kind: 'mismatch'; filesDigest: string; servedCommit: string };

const DIGEST = /^[0-9a-f]{64}$/;
// "-dirty": a throwaway ALLOW_DIRTY=1 build (audit REL-17); it reads and shows as what it is.
const COMMIT = /^(([0-9a-f]{7,40}|unknown)(-dirty)?)$/;

/** Strict enough to show; anything odd reads as "not available". */
export function parseReleaseManifest(text: string): ReleaseInfo | null {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (r.v !== 1 || typeof r.commit !== 'string' || !COMMIT.test(r.commit)) return null;
  if (typeof r.network !== 'string' || typeof r.filesDigest !== 'string' || !DIGEST.test(r.filesDigest)) return null;
  return { commit: r.commit, network: r.network, filesDigest: r.filesDigest };
}

/** loaded: undefined while reading, null when unreadable. */
export function releaseView(loaded: ReleaseInfo | null | undefined, appCommit: string, network: string): ReleaseView {
  if (loaded === undefined) return { kind: 'loading' };
  if (loaded === null) return { kind: 'missing' };
  if (loaded.commit === appCommit && loaded.network === network) return { kind: 'match', filesDigest: loaded.filesDigest };
  return { kind: 'mismatch', filesDigest: loaded.filesDigest, servedCommit: loaded.commit };
}
