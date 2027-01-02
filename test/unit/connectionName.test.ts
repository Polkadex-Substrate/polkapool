// M9 review L10: the spoken name of the network indicator does not repeat a word
// when the network label equals the badge (mainnet: "Polkadex" and "Polkadex").
import { describe, expect, test } from 'vitest';
import { connectionName } from '../../src/ui/connectionName.ts';

describe('connectionName', () => {
  test('a testnet name keeps the network segment', () => {
    expect(connectionName('Test network', 'Connected', 'Polkadex testnet')).toBe('Test network Connected. Polkadex testnet. View connection details.');
  });
  test('a mainnet name does not repeat the badge', () => {
    expect(connectionName('Polkadex', 'Connected', 'Polkadex')).toBe('Polkadex Connected. View connection details.');
  });
  test('with the test network notice on the page the name starts with the state (#541)', () => {
    expect(connectionName(null, 'Connected', 'Polkadex testnet')).toBe('Connected. Polkadex testnet. View connection details.');
  });
  test('the visible text is still the start of the name (WCAG 2.5.3)', () => {
    expect(connectionName('Polkadex', 'Offline', 'Polkadex').startsWith('Polkadex Offline')).toBe(true);
  });
});
