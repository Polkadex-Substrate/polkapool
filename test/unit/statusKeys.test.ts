import { describe, expect, test } from 'vitest';
import { FILL_AFTER_CEREMONY, STATUS_KEY_SLOTS, statusKeysFrom, statusKeysProblem } from '../../src/config/statusKeys.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';

const k = (c: string) => `0x${c.repeat(64)}`;

describe('status key slots', () => {
  test('empty today on both networks, so publicKeys is null and new operations stay off', () => {
    expect(STATUS_KEY_SLOTS['polkadex-testnet']).toEqual(['', '', '']);
    expect(STATUS_KEY_SLOTS.polkadex).toEqual(['', '', '']);
    expect(TESTNET.status.publicKeys).toBeNull();
    expect(MAINNET.status.publicKeys).toBeNull();
    expect(statusKeysProblem('polkadex-testnet')).toBe(`status public keys for polkadex-testnet are empty; ${FILL_AFTER_CEREMONY}`);
    expect(FILL_AFTER_CEREMONY).toContain('fill after ceremony');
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
