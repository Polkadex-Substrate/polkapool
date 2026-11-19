import { describe, expect, test } from 'vitest';
import { TESTNET } from '../../src/config/networks.ts';
import { withRpcOverride } from '../../src/config/rpcOverride.ts';
import { buildCsp } from '../../src/config/csp.ts';

describe('public RPC override', () => {
  test('unset or empty keeps the configured network', () => {
    expect(withRpcOverride(TESTNET)).toBe(TESTNET);
    expect(withRpcOverride(TESTNET, ' ')).toBe(TESTNET);
  });
  test('replaces the endpoint and CSP together while retaining the expected chain identity', () => {
    const net = withRpcOverride(TESTNET, ' wss://testnet.example/ws ');
    expect(net.rpc.endpoints).toEqual(['wss://testnet.example/ws']);
    expect(net.rpc.userSelectable).toEqual(net.rpc.endpoints);
    expect(net.genesisHash).toBe(TESTNET.genesisHash);
    expect(net.assets).toBe(TESTNET.assets);
    expect(buildCsp(net)).toContain('wss://testnet.example');
    expect(buildCsp(net)).not.toContain(TESTNET.rpc.endpoints[0]);
  });
  test('does not count the same primary endpoint as an independent source', () => {
    const net = withRpcOverride({ ...TESTNET, rpc: { ...TESTNET.rpc, crossCheck: ['wss://other.example'] } }, 'wss://other.example');
    expect(net.rpc.crossCheck).toEqual([]);
  });
  test.each(['https://node.example', 'ws://node.example', 'wss://user:password@node.example', 'wss://node.example/#fragment', 'wss://node.example/?' + 'token=secret'])('rejects invalid or credentialed overrides: %s', (url) => { // keyed-url: fixture
    expect(() => withRpcOverride(TESTNET, url)).toThrow(/Invalid VITE_POLKADEX_RPC_URL/);
  });
});
