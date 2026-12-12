import { afterEach, describe, expect, test, vi } from 'vitest';
import { fetchStatusFile } from '../../src/chain/statusClient.ts';
import { fetchReleaseInfo } from '../../src/chain/releaseInfo.ts';

const encoder = new TextEncoder();
const signal = new AbortController().signal;
const manifest = { v: 1, network: 'polkadex-testnet', commit: 'abcdef0', filesDigest: 'a'.repeat(64) };
afterEach(() => { vi.unstubAllGlobals(); });

for (const kind of ['status', 'manifest'] as const) {
  const limit = kind === 'status' ? 32_768 : 262_144;
  const data = kind === 'status' ? { body: '€', sigs: [] } : { ...manifest, files: ['€'] };
  const json = encoder.encode(JSON.stringify(data));
  const split = json.indexOf(0xe2) + 1; // Inside the three-byte character.
  const padded = new Uint8Array(limit).fill(32);
  padded.set(json);
  function read(response: Response) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    return kind === 'status' ? fetchStatusFile('/status.json', signal) : fetchReleaseInfo(signal);
  }
  async function refused(response: Response) {
    if (kind === 'status') await expect(read(response)).rejects.toThrow();
    else expect(await read(response)).toBeNull();
    expect(response.body?.locked).not.toBe(true);
  }

  describe(kind + ' response budget', () => {
    test('accepts exactly the byte limit across a split UTF-8 character despite an overstated length', async () => {
      const body = new ReadableStream({ start(c) {
        c.enqueue(padded.slice(0, split)); c.enqueue(padded.slice(split)); c.close();
      } });
      const response = new Response(body, { headers: { 'Content-Length': String(limit + 500) } });
      expect(await read(response)).toMatchObject(kind === 'status' ? data : { commit: manifest.commit });
      expect(body.locked).toBe(false);
    });

    test.each([false, true])('cancels at the first extra byte before reading the tail, understated length %s', async understated => {
      let pulls = 0;
      const cancel = vi.fn(async () => { if (understated) throw new Error('cancel failed'); });
      const body = new ReadableStream({
        pull(c) {
          pulls++;
          if (pulls === 1) c.enqueue(padded);
          else if (pulls === 2) c.enqueue(Uint8Array.of(32));
          else c.close();
        },
        cancel,
      }, { highWaterMark: 0 });
      const response = new Response(body, { headers: understated ? { 'Content-Length': '8' } : {} });
      await refused(response);
      expect(pulls).toBe(2);
      expect(cancel).toHaveBeenCalledOnce();
    });

    test('rejects one oversized chunk', async () => {
      const large = new Uint8Array(limit + 1).fill(32);
      large.set(padded);
      await refused(new Response(large));
    });

    test('rejects malformed UTF-8 inside otherwise valid JSON', async () => {
      const invalid = json.slice();
      invalid[split] = 255;
      await refused(new Response(invalid));
    });

    test('refuses absent and interrupted bodies', async () => {
      await refused(new Response(null));
      await refused(new Response(new ReadableStream({ pull(c) { c.error(new Error('interrupted')); } })));
    });
  });
}
