// The spike scripts cannot reach the testnet from CI; these tests keep their
// constants equal to the app config and run their offline parts.

import { describe, expect, test } from 'vitest';
import { TESTNET } from '../../src/config/networks.ts';
// @ts-expect-error plain JS module without types
import { TESTNET_GENESIS, TESTNET_RPC, TESTNET_SPEC, readCompact, u32le, hexToBytes, bytesToHex } from '../../scripts/spikes/rpc.mjs';

describe('spike constants follow the config', () => {
  test('rpc, genesis, spec', () => {
    expect(TESTNET_RPC).toBe(TESTNET.rpc.endpoints[0]);
    expect(TESTNET_GENESIS).toBe(TESTNET.genesisHash);
    expect(TESTNET_SPEC).toBe(TESTNET.minSpecVersion);
  });
  test('helpers', () => {
    expect(u32le(16)).toBe('0x10000000');
    expect(readCompact(hexToBytes('0x08'))).toEqual([1, 2]);
    expect(readCompact(hexToBytes('0x1501'))).toEqual([2, 69]);
    expect(bytesToHex(hexToBytes('0xabcd'))).toBe('0xabcd');
  });
  test('readCompact refuses a value cut short instead of decoding missing bytes as zero', () => {
    expect(() => readCompact(hexToBytes('0x'))).toThrow(RangeError);
    expect(() => readCompact(hexToBytes('0x15'))).toThrow(RangeError);
    expect(() => readCompact(hexToBytes('0x0200'))).toThrow(RangeError);
    expect(() => readCompact(hexToBytes('0x03aabb'))).toThrow(RangeError);
    expect(readCompact(hexToBytes('0xfeffffff'))).toEqual([4, 0x3fffffff]);
  });
});
