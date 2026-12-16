// The signed status file is served by the Worker from a KV namespace (audit
// REL-7, CEO decision 2026-11-17), not uploaded with the release. The switch
// and the code move apart: a code deploy or a `wrangler rollback` changes the
// Worker and the files, never the KV value, so it cannot bring back an older
// "open" file; publishing a new file (scripts/release/status-publish.sh)
// writes only the KV value and never deploys code. No network: the handler is
// called directly with a fake KV binding.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../../worker/index.ts';
import { NO_STORE } from '../../scripts/release/lib/headers.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = '{"body":"{\\"network\\":\\"polkadex-testnet\\",\\"seq\\":7}","sigs":[]}';
const req = (path: string, method = 'GET') => new Request(`https://swap-testnet.polkadex.ee${path}`, { method });
const kv = (value: string | null, seen: string[] = []) => ({ STATUS: { get: async (key: string) => { seen.push(key); return value; } } });

describe('worker/index.ts: /status.json comes from the STATUS KV namespace', () => {
  test('the stored file is served as it is: JSON, no-store, readable cross-origin, the security headers', async () => {
    const seen: string[] = [];
    const r = await worker.fetch(req('/status.json'), kv(FILE, seen));
    expect(seen).toEqual(['status.json']);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(FILE);
    expect(r.headers.get('content-type')).toBe('application/json');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
  });
  test('a query string still reads the same key; HEAD gets the headers and no body', async () => {
    expect(await (await worker.fetch(req('/status.json?x=1'), kv(FILE))).text()).toBe(FILE);
    const h = await worker.fetch(req('/status.json', 'HEAD'), kv(FILE));
    expect(h.status).toBe(200);
    expect(await h.text()).toBe('');
  });
  test('nothing stored yet: a 404 nothing keeps, so the app turns new operations off', async () => {
    const r = await worker.fetch(req('/status.json'), kv(null));
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
  });
  test('no binding (a deploy without kv_namespaces) is the same 404, never an error page', async () => {
    const r = await worker.fetch(req('/status.json'), {});
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
  });
  test('a KV read that fails is a 503 nothing keeps (the app fails closed on any non-200)', async () => {
    const r = await worker.fetch(req('/status.json'), { STATUS: { get: async () => { throw new Error('kv down'); } } });
    expect(r.status).toBe(503);
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(await r.text()).toBe('');
  });
  test('only GET and HEAD read the status: another method is a 405 and reads nothing', async () => {
    const seen: string[] = [];
    const r = await worker.fetch(req('/status.json', 'POST'), kv(FILE, seen));
    expect(r.status).toBe(405);
    expect(r.headers.get('allow')).toBe('GET, HEAD');
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(seen).toEqual([]);
  });
  test('every other path is still the not-found 404 and never reads KV', async () => {
    const seen: string[] = [];
    for (const p of ['/status.json.bak', '/assets/status.json', '/x']) {
      const r = await worker.fetch(req(p), kv(FILE, seen));
      expect(r.status, p).toBe(404);
      expect(await r.text()).toBe('Not found\n');
    }
    expect(seen).toEqual([]);
  });
});

describe('a code rollback cannot change the status (audit REL-7)', () => {
  const config = () => JSON.parse(readFileSync(join(REPO, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  test('the Worker runs first for /status.json, so no file in any release (current or rolled back) can answer it', () => {
    // and for the problem report endpoint (DECISIONS 280), which no file may answer either
    expect(config().assets.run_worker_first).toEqual(['/status.json', '/api/feedback']);
  });
  test('the answer depends only on the KV value: the same code with two values serves two files, and the code holds no status bytes', async () => {
    const other = FILE.replace('7', '8');
    expect(await (await worker.fetch(req('/status.json'), kv(FILE))).text()).toBe(FILE);
    expect(await (await worker.fetch(req('/status.json'), kv(other))).text()).toBe(other);
    for (const f of ['worker/index.ts', 'worker/notFound.ts']) expect(readFileSync(join(REPO, f), 'utf8'), f).not.toMatch(/"sigs"|seq\b/);
  });
  test('each environment binds its own namespace as STATUS; the binding lives in wrangler.jsonc, so every Worker version of one network reads the same value', () => {
    const c = config();
    expect(c.kv_namespaces).toBeUndefined();
    for (const e of ['testnet', 'mainnet']) {
      expect(c.env[e].kv_namespaces, e).toHaveLength(1);
      expect(c.env[e].kv_namespaces[0].binding, e).toBe('STATUS');
      expect(typeof c.env[e].kv_namespaces[0].id, e).toBe('string');
    }
    expect(c.env.testnet.kv_namespaces[0].id).toMatch(/^[0-9a-f]{32}$/);
    expect(c.env.mainnet.kv_namespaces[0].id).toBe('216d42e8a57848fba0e7a885f57a278e'); // polkapool-status-mainnet, created 2026-12-16
    expect(c.env.testnet.kv_namespaces[0].id).not.toBe(c.env.mainnet.kv_namespaces[0].id);
  });
});
