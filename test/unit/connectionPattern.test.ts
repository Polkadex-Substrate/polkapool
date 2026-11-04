import { describe, expect, test } from 'vitest';
import { connectionPattern } from '../../e2e/support/connectionPattern.ts';

describe('connectionPattern (M9 review L11)', () => {
  test('pins the whole name, not only its ends', () => {
    const p = connectionPattern('Test network', 'Connected', 'Polkadex testnet');
    expect(p.test('Test network Connected. Polkadex testnet. View connection details.')).toBe(true);
    expect(p.test('Test network Connected. Elsewhere. View connection details.')).toBe(false);
    expect(p.test('x Test network Connected. Polkadex testnet. View connection details.')).toBe(false);
    expect(p.test('Test network Connected. Polkadex testnet. View connection details. more')).toBe(false);
    expect(p.test('Test network Offline. Polkadex testnet. View connection details.')).toBe(false);
  });
  test('a mainnet pattern has no repeated segment and escapes the label', () => {
    expect(connectionPattern('Polkadex', 'Connected', 'Polkadex').test('Polkadex Connected. View connection details.')).toBe(true);
    expect(connectionPattern('A.B', 'Connected', 'A.B').test('AxB Connected. View connection details.')).toBe(false);
  });
});
