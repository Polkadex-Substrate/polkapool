// The look-only mainnet preview at swap.polkadex.ee (CEO, 23 Dec 2026): it may open while mainnet values are still
// null, and only while the config can start no swap, pool or move operation. The launch gate stays as it is.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import * as validate from '../../src/config/validate.ts';
import * as headers from '../../scripts/release/lib/headers.ts';

const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : '');
const problems = (c: unknown): string[] | null => (validate as unknown as { previewProblems?: (c: unknown) => string[] }).previewProblems?.(c) ?? null;

describe('previewProblems', () => {
  test('the shipped mainnet config may be previewed, and still may not launch', () => {
    expect(problems(MAINNET)).toEqual([]);
    expect(validate.validateNetwork(MAINNET).ok).toBe(false);
  });
  test('testnet is never previewed', () => {
    expect(problems(TESTNET)).toContain('the look-only preview is for mainnet');
  });
  test.each(['swap', 'pool', 'moveIn', 'moveOut', 'routeBuy', 'routeSell', 'sellAsOneApproval', 'selfDeliver'] as const)('%s switched on refuses it', (feature) => {
    expect(problems({ ...MAINNET, features: { ...MAINNET.features, [feature]: true } })).toContain(`features.${feature} is on; the look-only preview needs it off`);
  });
  test('fees in USDT, a bridge or a config problem refuses it', () => {
    expect(problems({ ...MAINNET, features: { ...MAINNET.features, feeInUsdt: { enabled: true, walletAllowlist: [] } } })).toEqual(['features.feeInUsdt is on; the look-only preview needs it off']);
    expect(problems({ ...MAINNET, bridge: TESTNET.bridge })).toContain('a bridge is configured; the look-only preview needs none');
    expect(problems({ ...MAINNET, siteUrl: 'nope' })).toContain('siteUrl is not a URL');
  });
});

describe('the preview build', () => {
  test('search engines are told to skip it; a release never says so', () => {
    const text = headers.headersFileText as (net: unknown, preview?: boolean) => string;
    expect(text(MAINNET, true)).toMatch(/^\/\*\n(?: {2}.*\n)* {2}X-Robots-Tag: noindex$/m);
    for (const net of [MAINNET, TESTNET]) expect(text(net)).not.toContain('X-Robots-Tag');
  });
  const run = (env: Record<string, string>) => spawnSync('bash', ['-c', '. scripts/release/lib/vite-env.sh; refuse_vite_env build'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  test('a release build refuses the preview switch, so it cannot reach testnet or the launch', () => {
    const r = run({ MAINNET_PREVIEW: '1' });
    expect(r.stdout).toContain('FAIL build: MAINNET_PREVIEW is set');
    expect(r.status).toBe(1);
    expect(run({ MAINNET_PREVIEW: '' }).status).toBe(0);
  });
  test('package.json has the one build command Cloudflare runs', () => {
    expect(JSON.parse(read('package.json')).scripts['build:preview']).toBe('NETWORK=polkadex MAINNET_PREVIEW=1 npm run build');
  });
  test('its Worker config is its own file: the placeholder Worker, the mainnet address, no testnet value', () => {
    const c = JSON.parse(read('wrangler.preview.jsonc').replace(/^\s*\/\/.*$/gm, '') || '{}');
    const main = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, ''));
    expect(c.name).toBe('polkapool-mainnet-placeholder');
    expect(c.env).toBeUndefined();
    // The hostname is attached in the dashboard. A route here would make every deploy write it, which the token of one
    // Worker may not do, and an old run could take the hostname back after the launch.
    expect(c.name && 'routes' in c, 'no routes').toBe(false);
    expect(c.kv_namespaces).toEqual(main.env.mainnet.kv_namespaces);
    expect(c.observability).toEqual(main.env.mainnet.observability);
    for (const k of ['main', 'compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls']) expect(c[k]).toEqual(main[k]);
    expect(c.assets).toEqual({ ...main.assets, directory: './dist' });
    const ids = (x: { ratelimits: { namespace_id: string }[] }) => x.ratelimits.map((r) => r.namespace_id);
    for (const id of ids(c)) expect([...ids(main.env.testnet), ...ids(main.env.mainnet)]).not.toContain(id);
  });
});
