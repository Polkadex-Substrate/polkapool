import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, createServer, type Rollup } from 'vite';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { buildCsp, buildDevCsp, cspForCommand } from '../../src/config/csp.ts';

const ROOT = resolve(import.meta.dirname, '../..');
// A developer's local RPC must not change the policy expected by these tests.
beforeEach(() => { vi.stubEnv('VITE_POLKADEX_RPC_URL', ''); });
afterEach(() => { vi.unstubAllEnvs(); });
const metaCsp = (html: string): string => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  if (!m?.[1]) throw new Error('no CSP meta tag in the page');
  return m[1].replaceAll('&#39;', "'");
};
const directive = (csp: string, name: string): string => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

describe('dev CSP (npm run dev) versus the strict build CSP', () => {
  test('the dev policy lets Vite inject styles and the refresh preamble, and reach the HMR websocket', () => {
    const dev = buildDevCsp(TESTNET);
    expect(directive(dev, 'style-src')).toBe("style-src 'self' 'unsafe-inline'");
    expect(directive(dev, 'script-src')).toBe("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'");
    expect(directive(dev, 'connect-src')).toContain('ws://localhost:*');
    expect(directive(dev, 'connect-src')).toContain('ws://127.0.0.1:*');
  });

  test('the dev policy keeps every other directive, including the network connect-src list', () => {
    const strict = buildCsp(TESTNET);
    const dev = buildDevCsp(TESTNET);
    for (const name of ['default-src', 'img-src', 'font-src', 'object-src', 'base-uri', 'form-action', 'manifest-src']) {
      expect(directive(dev, name)).toBe(directive(strict, name));
    }
    expect(directive(dev, 'connect-src').startsWith(directive(strict, 'connect-src'))).toBe(true);
    const flagged = { ...TESTNET, features: { ...TESTNET.features, hbSdkWorker: true } };
    expect(buildDevCsp(flagged)).toContain('worker-src blob:');
  });

  test('the strict policy is untouched: no unsafe-inline, no websockets to localhost', () => {
    for (const net of [TESTNET, MAINNET]) {
      expect(buildCsp(net)).not.toMatch(/'unsafe-inline'|'unsafe-eval'|ws:\/\/localhost/);
    }
  });

  test('a build always gets the strict policy; only serve gets the dev one', () => {
    expect(cspForCommand('build', TESTNET)).toBe(buildCsp(TESTNET));
    expect(cspForCommand('serve', TESTNET)).toBe(buildDevCsp(TESTNET));
    expect(cspForCommand('build', MAINNET)).toBe(buildCsp(MAINNET));
  });
});

describe('the real vite pipeline', () => {
  test('an environment RPC override reaches both the browser module and the CSP', async () => {
    vi.stubEnv('VITE_POLKADEX_RPC_URL', 'wss://custom-testnet.example/ws');
    let server;
    try {
      server = await createServer({ root: ROOT, configFile: resolve(ROOT, 'vite.config.ts'), server: { middlewareMode: true }, logLevel: 'silent' });
      const page = await server.transformIndexHtml('/', readFileSync(resolve(ROOT, 'index.html'), 'utf8'));
      expect(metaCsp(page)).toContain('wss://custom-testnet.example');
      expect(server.config.define?.__POLKADEX_RPC_URL__).toBe(JSON.stringify('wss://custom-testnet.example/ws'));
      expect(metaCsp(page)).not.toContain(TESTNET.rpc.endpoints[0]);
    } finally {
      await server?.close();
      vi.unstubAllEnvs();
    }
  });

  test('the dev server index allows inline styles and the strict CSP is not what it serves', async () => {
    const server = await createServer({ root: ROOT, configFile: resolve(ROOT, 'vite.config.ts'), server: { middlewareMode: true }, logLevel: 'silent' });
    try {
      const page = await server.transformIndexHtml('/', readFileSync(resolve(ROOT, 'index.html'), 'utf8'));
      const csp = metaCsp(page);
      expect(directive(csp, 'style-src')).toContain("'unsafe-inline'");
      expect(csp).toBe(buildDevCsp(TESTNET));
      // The stylesheet is delivered as a module that injects a <style>: that is
      // what the strict policy blocked.
      const css = await server.transformRequest('/src/ui/styles.css');
      expect(css?.code).toContain('__vite__updateStyle');
      expect(page).toContain('/@vite/client');
    } finally {
      await server.close();
    }
  });

  test('the build index keeps the strict CSP, links its stylesheet and has no inline style or script', async () => {
    const out = (await build({ root: ROOT, configFile: resolve(ROOT, 'vite.config.ts'), build: { write: false }, logLevel: 'silent' })) as Rollup.RollupOutput;
    const files = out.output;
    const indexAsset = files.find((f) => f.fileName === 'index.html');
    expect(indexAsset?.type).toBe('asset');
    const page = String((indexAsset as Rollup.OutputAsset).source);
    expect(metaCsp(page)).toBe(buildCsp(TESTNET));
    expect(metaCsp(page)).not.toContain('unsafe-inline');
    expect(page).toMatch(/<link rel="stylesheet"[^>]+href="\.\/assets\/[^"]+\.css"/);
    expect(page).not.toMatch(/<style|<script(?![^>]*\ssrc=)| style="/);
    expect(files.some((f) => /^assets\/.*\.css$/.test(f.fileName))).toBe(true);
  });
});
