import { describe, expect, test } from 'vitest';
import { capProblems, capVerdict } from '../../src/core/bridge/caps.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';

describe('per-transfer advisory caps (FR-B8)', () => {
  test('null means no cap; the cap itself is allowed, one unit more is not', () => {
    expect(capVerdict(10n, null)).toBe('none');
    expect(capVerdict(10n, 10n)).toBe('within');
    expect(capVerdict(9n, 10n)).toBe('within');
    expect(capVerdict(11n, 10n)).toBe('over');
  });
  test('each cap is null or a positive u128, per direction and token', () => {
    expect(capProblems({ in: { PDEX: null, USDT: 1n }, out: { PDEX: null, USDT: null } })).toEqual([]);
    expect(capProblems({ in: { PDEX: 0n, USDT: null }, out: { PDEX: null, USDT: 1n << 128n } })).toEqual(['advisoryCaps.in.PDEX', 'advisoryCaps.out.USDT']);
  });
  test('testnet limits each USDT move to 2,500 USDT in both directions, a starting setting (issue 159), in Polkadex base units, and PDEX has no limit', () => {
    expect(SEPOLIA.advisoryCaps).toEqual({ in: { PDEX: null, USDT: 2_500_000_000n }, out: { PDEX: null, USDT: 2_500_000_000n } });
    expect(TESTNET.assets.USDT!.decimals).toBe(6);
    expect(MAINNET.bridge).toBeNull();
  });
  test('a broken cap fails config validation', () => {
    const bad = { ...TESTNET, bridge: { ...SEPOLIA, advisoryCaps: { in: { PDEX: -1n, USDT: null }, out: { PDEX: null, USDT: null } } } };
    expect(validateConfig(bad).join(';')).toContain('bridge.advisoryCaps.in.PDEX must be null or a positive amount');
    expect(validateConfig(TESTNET)).toEqual([]);
  });
});
