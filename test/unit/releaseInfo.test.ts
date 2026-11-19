import { describe, expect, test, vi } from 'vitest';
import { parseReleaseManifest, releaseView } from '../../src/core/release/manifest.ts';
import { fetchReleaseInfo, RELEASE_MANIFEST_PATH } from '../../src/chain/releaseInfo.ts';

const D = 'a'.repeat(64);
const good = { v: 1, commit: 'abcdef012345', network: 'polkadex-testnet', filesDigest: D, files: [] };

describe('parseReleaseManifest', () => {
  test('reads commit, network and filesDigest', () => {
    expect(parseReleaseManifest(JSON.stringify(good))).toEqual({ commit: 'abcdef012345', network: 'polkadex-testnet', filesDigest: D });
    expect(parseReleaseManifest(JSON.stringify({ ...good, commit: 'unknown' }))!.commit).toBe('unknown');
    // An ALLOW_DIRTY build is stamped <sha>-dirty (audit REL-17); it still reads, and shows as what it is.
    expect(parseReleaseManifest(JSON.stringify({ ...good, commit: 'abcdef012345-dirty' }))!.commit).toBe('abcdef012345-dirty');
    expect(parseReleaseManifest(JSON.stringify({ ...good, commit: 'unknown-dirty' }))!.commit).toBe('unknown-dirty');
  });
  test.each([
    '{', 'null', '[]', JSON.stringify({ ...good, v: 2 }), JSON.stringify({ ...good, commit: 5 }), JSON.stringify({ ...good, commit: 'xyz' }),
    JSON.stringify({ ...good, network: 1 }), JSON.stringify({ ...good, filesDigest: 1 }), JSON.stringify({ ...good, filesDigest: 'ab' }),
  ])('anything odd is not available: %s', (t) => { expect(parseReleaseManifest(t)).toBeNull(); });
});

describe('releaseView', () => {
  const info = { commit: 'abc1234', network: 'polkadex-testnet', filesDigest: D };
  test('loading, missing, match, mismatch by commit or network', () => {
    expect(releaseView(undefined, 'abc1234', 'polkadex-testnet')).toEqual({ kind: 'loading' });
    expect(releaseView(null, 'abc1234', 'polkadex-testnet')).toEqual({ kind: 'missing' });
    expect(releaseView(info, 'abc1234', 'polkadex-testnet')).toEqual({ kind: 'match', filesDigest: D });
    expect(releaseView(info, 'fff0000', 'polkadex-testnet')).toEqual({ kind: 'mismatch', filesDigest: D, servedCommit: 'abc1234' });
    expect(releaseView(info, 'abc1234', 'polkadex').kind).toBe('mismatch');
  });
});

describe('fetchReleaseInfo', () => {
  const signal = new AbortController().signal;
  test('reads the same-origin manifest without cache or credentials', async () => {
    const load = vi.fn(async () => new Response(JSON.stringify(good)));
    expect(await fetchReleaseInfo(signal, load as unknown as typeof fetch)).toEqual({ commit: good.commit, network: good.network, filesDigest: D });
    expect(load).toHaveBeenCalledWith(RELEASE_MANIFEST_PATH, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal });
  });
  test('a missing, huge or failing read is null', async () => {
    expect(await fetchReleaseInfo(signal, (async () => new Response('', { status: 404 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchReleaseInfo(signal, (async () => new Response('x'.repeat(262_145))) as unknown as typeof fetch)).toBeNull();
    expect(await fetchReleaseInfo(signal, (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBeNull();
  });
  test('uses the global fetch by default', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(good)));
    expect((await fetchReleaseInfo(signal))!.filesDigest).toBe(D);
    spy.mockRestore();
  });
});
