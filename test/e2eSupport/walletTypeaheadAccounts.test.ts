import { expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { TYPEAHEAD_ACCOUNTS } from '../../e2e/support/walletTypeaheadAccounts.ts';
import { toPolkadexAccounts } from '../../src/wallets/injected.ts';
import { TESTNET } from '../../src/config/networks.ts';

test('typeahead fixture exposes both named accounts through the real wallet decoder', () => {
  const signer = {};
  const accounts = toPolkadexAccounts(TYPEAHEAD_ACCOUNTS, 'talisman', signer, { hash: (b) => blake2AsU8a(b, 512), genesisHash: TESTNET.genesisHash });
  expect(accounts.map((a) => a.name)).toEqual(['Alice', 'Main account']);
  expect(accounts.map((a) => a.address)).toEqual(TYPEAHEAD_ACCOUNTS.map((a) => a.address));
  expect(new Set(accounts.map((a) => a.address)).size).toBe(2);
});
