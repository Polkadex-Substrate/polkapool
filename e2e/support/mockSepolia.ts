import type { Page } from '@playwright/test';
import { addressWord, asciiHex, bytesCall, call, word } from '../../src/bridge/abi.ts';
import { expect, NET } from './flowFixtures.ts';

// Read-only responses for the simulated Move review. Unexpected methods fail the test.
export async function mockSepolia(page: Page, invalidPdexUnit = false) {
  const bridge = NET.bridge!;
  // The token behind the gateway must be the configured one, or the app refuses the route.
  const token = bridge.walletTokens.USDT.address;
  const replies = new Map([
    [call('host()'), addressWord(bridge.host)],
    [bytesCall('supportedChain(bytes)', asciiHex(bridge.stateMachine)), word(32n) + word(8n) + bridge.palletId.slice(2).padEnd(64, '0')],
    [call('paused()'), word(0n)], [call('frozen()'), word(0n)],
    [call('underlying()'), addressWord(token)], [call('decimals()'), word(6n)],
    [call('dailyCap()'), word(100_000_000n)], [call('usedToday()'), word(0n)],
  ]);
  const fee = bytesCall('feeOf(bytes)', asciiHex(bridge.stateMachine));
  let quotes = 0;
  if (invalidPdexUnit) {
    replies.set(call('decimals()'), word(18n));
    // Fee enabled, but the required amount unit cannot be zero.
    replies.set(fee, word(1n) + word(1n) + word(0n));
  }
  await page.route(new URL(bridge.rpcUrl).href, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { method, id, params } = route.request().postDataJSON();
    let result: string;
    if (method === 'eth_chainId') result = '0x' + bridge.chainId.toString(16);
    else if (method === 'eth_getCode') result = '0x01';
    else if (method === 'eth_blockNumber') result = '0x10';
    else {
      expect(method).toBe('eth_call');
      if (params[0].data === fee) quotes++;
      const data = replies.get(params[0].data);
      expect(data).toBeDefined();
      result = '0x' + data;
    }
    await route.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  return () => quotes;
}
