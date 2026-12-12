// The not-found Worker (worker/index.ts, wrangler.jsonc "main", and
// worker/notFound.ts). Cloudflare
// applied the dist/_headers rule for /assets/* to the 404 of a missing file,
// so a 404 went out as "public, max-age=31536000, immutable": a browser that
// asked an old or not yet deployed chunk name could keep that 404 for a year,
// and a rollback that serves the same name again would not reach it. Workers
// static assets run the Worker only when no file matches, and _headers is not
// applied to a Worker's response, so this code alone decides the headers of
// every miss. No network: the handler is called directly.
import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../../worker/index.ts';
import { NOT_FOUND_HEADERS, notFound } from '../../worker/notFound.ts';
import { headerRules, NO_STORE } from '../../scripts/release/lib/headers.ts';
import { TESTNET } from '../../src/config/networks.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = (path: string, method = 'GET') => new Request(`https://swap-testnet.polkadex.ee${path}`, { method });

describe('worker/index.ts: every request that matches no file', () => {
  test.each(['/assets/does-not-exist-9049.js', '/assets/BridgeSwap-old.js', '/nope', '/favicon.ico'])('%s is a 404 that no browser or cache keeps', async (path) => {
    const r = await worker.fetch(req(path), {});
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe(NO_STORE);
    expect(r.headers.get('cache-control')).not.toMatch(/immutable|max-age=[1-9]|public/);
    expect(r.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await r.text()).toBe('Not found\n');
  });
  test('/api/faucet is no longer handled: every method is the same not-found 404 and nothing is called (DECISIONS 278)', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    try {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const r = await worker.fetch(new Request('https://swap-testnet.polkadex.ee/api/faucet', { method, headers: { origin: 'https://swap-testnet.polkadex.ee', 'X-Faucet-Address': 'es' } }), {});
        expect(r.status, method).toBe(404);
        expect(r.headers.get('cache-control')).toBe(NO_STORE);
        expect(await r.text()).toBe('Not found\n');
      }
      expect(send).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  test('HEAD gets the same status and headers with no body; any method is a 404', async () => {
    const h = notFound(req('/assets/x.js', 'HEAD'));
    expect(h.status).toBe(404);
    expect(h.headers.get('cache-control')).toBe(NO_STORE);
    expect(await h.text()).toBe('');
    expect(notFound(req('/assets/x.js', 'POST')).status).toBe(404);
  });
  test('it sets exactly its header list: the security headers of dist/_headers (/*) and a CSP that allows nothing', () => {
    const r = notFound(req('/x'));
    const got = [...r.headers.entries()].sort();
    expect(got).toEqual(NOT_FOUND_HEADERS.map(([k, v]) => [k.toLowerCase(), v]).sort());
    const all = new Map(headerRules(TESTNET).find(([p]) => p === '/*')![1]);
    for (const k of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Strict-Transport-Security', 'Cross-Origin-Opener-Policy']) {
      expect(r.headers.get(k), k).toBe(all.get(k));
    }
    expect(all.get('Permissions-Policy')).toContain('display-capture=(self)');
    expect(r.headers.get('permissions-policy')).toBe(all.get('Permissions-Policy')!.replace('display-capture=(self)', 'display-capture=()'));
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
  });
  test('the Worker is standalone: notFound.ts imports nothing, the entry imports only it and exports only the handler, so the uploaded script carries no app code', () => {
    const body = readFileSync(join(REPO, 'worker/notFound.ts'), 'utf8');
    expect(body).not.toMatch(/^\s*import\s/m);
    expect(body).not.toMatch(/env\.ASSETS|caches\.|\bfetch\(/);
    const entry = readFileSync(join(REPO, 'worker/index.ts'), 'utf8');
    expect(entry.match(/^import\s.*$/gm)).toEqual(["import { NOT_FOUND_HEADERS, notFound } from './notFound.ts';"]);
    // One public entry. The faucet relay is gone (DECISIONS 278); only Slack's file API, upload and text webhook receive reports.
    expect(entry.match(/^export\s.*$/gm)).toEqual(['export default {']);
    expect(entry).not.toMatch(/env\.ASSETS|caches\.|\.put\(|\.delete\(|FAUCET|faucet/);
    expect(entry.match(/\bfetch\(\w*/g)).toEqual(['fetch(', 'fetch(uploadUrl', 'fetch(hook', 'fetch(request']);
    expect(Object.keys(worker)).toEqual(['fetch']);
  });
});
