// Reads ./release-manifest.json from the app's own origin (connect-src
// 'self'). Any failure reads as "not available"; it never blocks anything.
import { boundedText } from './boundedText.ts';
import { parseReleaseManifest, type ReleaseInfo } from '../core/release/manifest.ts';

export const RELEASE_MANIFEST_PATH = './release-manifest.json';
const MAX_MANIFEST_BYTES = 262_144;

export async function fetchReleaseInfo(signal: AbortSignal, load: typeof fetch = fetch): Promise<ReleaseInfo | null> {
  try {
    const r = await load(RELEASE_MANIFEST_PATH, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal });
    if (!r.ok) return null;
    return parseReleaseManifest(await boundedText(r, MAX_MANIFEST_BYTES, 'manifest'));
  } catch {
    return null;
  }
}
