// The build-time RPC override is for testnet only. These run the real
// vite.config.ts in a child process (it reads NETWORK at import) through
// vite's own config resolution, the same step `vite build` starts with.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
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
