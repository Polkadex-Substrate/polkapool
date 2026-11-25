import { describe, expect, test } from 'vitest';
import { FILL_AFTER_CEREMONY, STATUS_KEY_SLOTS, statusKeysFrom, statusKeysProblem } from '../../src/config/statusKeys.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { currentStatusState, statusGate } from '../../src/chain/statusGate.ts';
import { FEATURES } from '../../src/core/status/statusFile.ts';
import { validateConfig } from '../../src/config/validate.ts';

const k = (c: string) => `0x${c.repeat(64)}`;

describe('status key slots', () => {
  test('testnet pins the three supplied public keys and still requires verified status', () => {
    const keys = [
      '0xa35a43fdd07c7eff908f3f8d87270f7f6f9a063c543195021b685cad099fe6fd',
      '0x8df6ae5e591d002f7452949de763c2f401d5bb9c1b84b12ede5d337925ffd726',
      '0xd478946aeee17159849ce05ed7bb1821a943765a290ba492fc3ee10e01e25e55',
    ];
    expect(STATUS_KEY_SLOTS['polkadex-testnet']).toEqual(keys);
    expect(TESTNET.status.publicKeys).toEqual(keys);
    expect(TESTNET.status.threshold).toBe(2);
    expect(statusKeysProblem('polkadex-testnet')).toBeNull();
    const initial = currentStatusState(TESTNET);
    expect(initial).toEqual({ kind: 'unverified', reason: 'notYetRead' });
    for (const feature of FEATURES) expect(statusGate(feature, initial, 0, TESTNET)).toBe(false);
    expect(STATUS_KEY_SLOTS.polkadex).toEqual(['', '', '']);
    expect(MAINNET.status.publicKeys).toBeNull();
    expect(statusKeysProblem('polkadex')).toContain(FILL_AFTER_CEREMONY);
    expect(statusKeysFrom(['', '', ''])).toBeNull();
  });
  test('three good keys are used as given (trimmed)', () => {
    expect(statusKeysFrom([` ${k('a')}`, k('b'), k('c')])).toEqual([k('a'), k('b'), k('c')]);
    expect(statusKeysProblem('polkadex', [k('a'), k('b'), k('c')])).toBeNull();
  });
  test('a half-filled or bad set is a loud config error, never a smaller set', () => {
    expect(statusKeysProblem('polkadex', [k('a'), '', ''])).toMatch(/status public key 2 for polkadex is not 0x/);
    expect(statusKeysProblem('polkadex', [k('a'), k('a'), k('c')])).toBe('status public keys for polkadex must be three different keys');
    const half = statusKeysFrom([k('a'), '', ''])!;
    expect(validateConfig({ ...TESTNET, status: { ...TESTNET.status, publicKeys: half } })).toContain('status.publicKeys[1] is not a 32-byte hex key');
  });
});
