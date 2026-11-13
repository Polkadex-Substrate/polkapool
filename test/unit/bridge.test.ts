import { describe, expect, test } from 'vitest';
import { arrivalSpend, bridgeBudget, convertAmount } from '../../src/core/bridge/amount.ts';
import { address, addressWord, asciiHex, bytesCall, call, hex, returnedAddress, returnedBytes, selector, sendCall, uint, word } from '../../src/bridge/abi.ts';

describe('exact cross-network amounts', () => {
  test('converts both ways without loss, including EVM decimals below local decimals', () => {
    expect(convertAmount(1234567n, 6, 12)).toBe(1234567000000n);
    expect(convertAmount(1234567000000n, 12, 6)).toBe(1234567n);
    expect(convertAmount(1n, 12, 12)).toBe(1n);
    expect(() => convertAmount(1234567000001n, 12, 6)).toThrow('precision');
    for (const v of [0n, -1n, 1n << 128n]) expect(() => convertAmount(v, 12, 6)).toThrow('amount');
    for (const d of [-1, 31, 1.5, NaN]) expect(() => convertAmount(1n, d, 12)).toThrow('decimals');
    expect(() => convertAmount((1n << 128n) - 1n, 0, 30)).toThrow('amount');
  });
  test('budgets token fee on top, PDEX delivery separately and rounds the network buffer up', () => {
    expect(bridgeBudget(100n, 3n, 5n, 11n, true)).toEqual({ token: 103n, native: 122n });
    expect(bridgeBudget(100n, 3n, 5n, 11n, false)).toEqual({ token: 103n, native: 19n });
    for (const args of [[0n, 0n, 0n, 0n], [1n, -1n, 0n, 0n], [1n, 0n, -1n, 0n], [1n, 0n, 0n, -1n]] as const) {
      expect(() => bridgeBudget(args[0], args[1], args[2], args[3], false)).toThrow('amount');
    }
  });
});

describe('HFT narrow Ethereum ABI', () => {
  test('standard ERC20 selectors and EIP-55 address validation', () => {
    expect(selector('approve(address,uint256)')).toBe('0x095ea7b3');
    expect(selector('balanceOf(address)')).toBe('0x70a08231');
    expect(address('0x52908400098527886E0F7030069857D2E4169EE7')).toBe('0x52908400098527886e0f7030069857d2e4169ee7');
    expect(address('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toBe('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed');
    expect(() => address('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD')).toThrow('address');
    expect(() => address(`0x${'0'.repeat(40)}`)).toThrow('address');
    expect(() => address('0x12')).toThrow('address');
    expect(() => hex('0xg1')).toThrow('hex');
    expect(() => word(-1n)).toThrow('uint256');
    expect(() => word(1n << 256n)).toThrow('uint256');
  });
  test('dynamic tuple layout follows the Solidity SendParams ABI, with empty call data', () => {
    const to = `0x${'46'.repeat(32)}`, dest = asciiHex('SUBSTRATE-PDEX');
    const p = { dest, to, amount: 1234567n, timeout: 3600, relayerFee: 9n };
    const data = sendCall('send', p);
    const args = `0x${data.slice(10)}`;
    expect(uint(args)).toBe(32n); // tuple offset
    expect([1, 2, 3, 4, 5, 6].map((i) => uint(args, i))).toEqual([192n, 256n, 1234567n, 3600n, 9n, 320n]);
    expect(uint(args, 7)).toBe(14n);
    expect(hex(args).slice(8 * 64, 8 * 64 + 28)).toBe(hex(dest));
    expect(uint(args, 9)).toBe(32n);
    expect(hex(args).slice(10 * 64, 11 * 64)).toBe(hex(to));
    expect(uint(args, 11)).toBe(0n);
    expect(sendCall('quote', p).slice(10)).toBe(data.slice(10));
    expect(() => sendCall('send', { ...p, timeout: -1 })).toThrow('timeout'); expect(uint(`0x${sendCall('send', { ...p, timeout: 0 }).slice(10)}`, 4)).toBe(0n);
    expect(bytesCall('supportedChain(bytes)', dest)).toBe(call('supportedChain(bytes)', word(32n), word(14n), hex(dest).padEnd(64, '0')));
  });
  test('rejects malformed responses instead of using zero/default values', () => {
    const a = `0x${'12'.repeat(20)}`;
    expect(returnedAddress(`0x${addressWord(a)}`)).toBe(a);
    expect(returnedBytes(`0x${word(32n)}${word(3n)}aabbcc${'0'.repeat(58)}`)).toBe('0xaabbcc');
    expect(() => uint('0x')).toThrow('short ABI');
    expect(() => returnedAddress(`0x${word(1n << 160n)}`)).toThrow('ABI address');
    expect(() => returnedBytes(`0x${word(64n)}${word(0n)}`)).toThrow('ABI offset');
    expect(() => returnedBytes(`0x${word(32n)}${word(200n)}`)).toThrow('ABI length');
  });
});
describe('spendable part of an arrival', () => {
  const native = (free: bigint) => ({ free, reserved: 0n, frozen: 0n });
  const b = (pdex: bigint, usdt: bigint, status: 'Liquid' | 'Frozen' = 'Liquid') => ({ native: native(pdex), usdt: { balance: usdt, status } });
  test('never more than arrived, never the wallet minimum, never the PDEX kept for the swap fee', () => {
    expect(arrivalSpend(10n, 'USDT', b(0n, 100n), 1n, 5n, 2000)).toBe(10n);
    expect(arrivalSpend(10n, 'USDT', b(0n, 10n), 1n, 5n, 2000)).toBe(9n);
    expect(arrivalSpend(10n, 'USDT', b(0n, 10n, 'Frozen'), 1n, null, 2000)).toBe(0n);
    expect(arrivalSpend(2000n, 'PDEX', b(2000n, 0n), 1000n, 100n, 2000)).toBe(880n);
    expect(arrivalSpend(2000n, 'PDEX', b(9000n, 0n), 1000n, 'failed', 2000)).toBe(2000n);
    expect(arrivalSpend(2000n, 'PDEX', null, 1000n, null, 2000)).toBe(1000n);
    expect(arrivalSpend(10n, 'PDEX', null, 1000n, 100n, 2000)).toBe(0n);
  });
});
