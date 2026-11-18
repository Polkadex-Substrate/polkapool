// The build-time RPC override is for testnet only. These run the real
// vite.config.ts in a child process (it reads NETWORK at import) through
// vite's own config resolution, the same step `vite build` starts with.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { COPY } from '../../src/copy/en.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const script = "import { resolveConfig } from 'vite'; await resolveConfig({ configFile: 'vite.config.ts', logLevel: 'silent' }, 'build', 'production');";

function resolveWith(env: Record<string, string>) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root, encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, NETWORK: '', VITE_POLKADEX_RPC_URL: '', ...env },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

describe('RPC override and the network', () => {
  test('mainnet refuses an override; unset or blank keeps the reviewed endpoints', () => {
    expect(() => withRpcOverride(MAINNET, 'wss://node.example')).toThrow(/testnet builds only/);
    expect(withRpcOverride(MAINNET, '')).toBe(MAINNET);
    expect(withRpcOverride(MAINNET, null)).toBe(MAINNET);
    expect(withRpcOverride(TESTNET, 'wss://node.example').rpc.endpoints).toEqual(['wss://node.example']);
  });
  test('a mainnet build with the override set fails at config time, naming the variable', () => {
    const r = resolveWith({ NETWORK: 'polkadex', VITE_POLKADEX_RPC_URL: 'wss://node.example' });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/VITE_POLKADEX_RPC_URL is set, but polkadex is mainnet/);
  }, 60_000);
  test('a testnet build prints the override it uses', () => {
    const r = resolveWith({ NETWORK: 'polkadex-testnet', VITE_POLKADEX_RPC_URL: 'wss://node.example' });
    expect(r.status).toBe(0);
    expect(r.out).toContain('[polkapool] polkadex-testnet: RPC override VITE_POLKADEX_RPC_URL=wss://node.example');
  }, 60_000);
  test('a mainnet build without the override resolves', () => {
    const r = resolveWith({ NETWORK: 'polkadex' });
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('RPC override');
  }, 60_000);
});

// Audit REL-10: README startup (override in .env.local) then `npm run check`
// must agree. postbuild writes _headers; it must use the same overridden
// network as vite.config.ts used for the meta CSP.
describe('the header CSP follows the RPC override (REL-10)', () => {
  const OVERRIDE = 'wss://node.override.example';
  function buildWith(env: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'polkapool-rel10-'));
    const dist = join(dir, 'dist');
    const full = { ...process.env, NETWORK: 'polkadex-testnet', VITE_POLKADEX_RPC_URL: '', DIST_DIR: dist, NODE_ENV: 'production', ...env };
    const vite = join(root, 'node_modules/vite/bin/vite.js');
    const b = spawnSync(process.execPath, [vite, 'build', '--mode', 'production', '--outDir', dist, '--emptyOutDir'], { cwd: root, encoding: 'utf8', env: full, timeout: 120_000 });
    expect(b.status, b.stdout + b.stderr).toBe(0);
    const p = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(root, 'scripts/release/postbuild.mjs')], { cwd: root, encoding: 'utf8', env: full, timeout: 120_000 });
    const headers = existsSync(join(dist, '_headers')) ? readFileSync(join(dist, '_headers'), 'utf8') : '';
    const index = readFileSync(join(dist, 'index.html'), 'utf8');
    rmSync(dir, { recursive: true, force: true });
    return { post: p, headers, index };
  }
  const metaCsp = (index: string) => /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(index)?.[1] ?? '';
  const headerCsp = (headers: string) => /Content-Security-Policy: (.*)/.exec(headers)?.[1] ?? '';

  test('a testnet build with an override: the header CSP is the meta CSP plus frame-ancestors, and names the override', () => {
    const { post, headers, index } = buildWith({ VITE_POLKADEX_RPC_URL: OVERRIDE });
    expect(post.status, post.stdout + post.stderr).toBe(0);
    expect(metaCsp(index)).toContain(OVERRIDE);
    expect(headerCsp(headers)).toBe(`${metaCsp(index)}; frame-ancestors 'none'`);
  }, 240_000);

  test('a build without an override keeps the reviewed endpoints in both, and the tab title reads like the running app (UI-12)', () => {
    const { headers, index } = buildWith({});
    expect(/<title>(.*?)<\/title>/.exec(index)?.[1]).toBe(COPY['app.titleTestnet'].replace('{app}', COPY['app.name']));
    expect(metaCsp(index)).not.toContain(OVERRIDE);
    expect(headerCsp(headers)).toBe(`${metaCsp(index)}; frame-ancestors 'none'`);
  }, 240_000);

  test('postbuild on its own refuses a mainnet build with the override, with one clear line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'polkapool-rel10b-'));
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    const p = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(root, 'scripts/release/postbuild.mjs')], {
      cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...process.env, NETWORK: 'polkadex', VITE_POLKADEX_RPC_URL: OVERRIDE, DIST_DIR: dir },
    });
    rmSync(dir, { recursive: true, force: true });
    expect(p.status).toBe(1);
    expect(p.stderr).toMatch(/postbuild: .*testnet builds only/);
  });
});
