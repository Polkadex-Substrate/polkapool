import { expect, test } from 'vitest';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';
import { filterLocalActivity, filterMoves } from '../../src/features/activity/filter.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { ALICE, ETH } from '../helpers/moveSetup.ts';

const local: ActivityRecord = { v: 1, id: 'abcd1234', network: TESTNET.id, account: ALICE, kind: 'swap', createdMs: 1, updatedMs: 1,
  state: 'signing', legs: [{ chain: 'polkadex', kind: 'swap', state: 'signing' }], amounts: {},
  pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
const renamed = { ...TESTNET, assets: { ...TESTNET.assets, PDEX: { ...TESTNET.assets.PDEX, symbol: 'POLKA' } } };

test('local records with no network hash remain searchable by identity, account and configured token symbols', () => {
  const records = Object.freeze([local]);
  for (const query of ['abcd1234', ALICE, 'polka', 'PDEX', 'tUSDT']) expect(filterLocalActivity(records, renamed, 'swap', query)).toEqual([local]);
  expect(filterLocalActivity(records, renamed, 'move', '')).toEqual([]);
  expect(filterLocalActivity(records, renamed, 'pool', '')).toEqual([]);
});

test('incoming approvals without hashes match either wallet and their asset without inventing references', () => {
  const incoming = savedMove({ id: 'incoming', sender: ETH, recipient: ALICE, form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' },
    approval: true, hash: null, commitment: null, state: 'unknown' });
  for (const query of [ETH, ALICE, 'USDT', 'incoming']) expect(filterMoves([incoming], TESTNET, 'move', query)).toEqual([incoming]);
  expect(filterMoves([incoming], TESTNET, 'all', '0x99999')).toEqual([]);
});

test('a combined swap and move matches both assets, including the configured PDEX symbol', () => {
  const plain = savedMove(), combined = savedMove({ id: 'sale', sell: { amountIn: '1', minOut: '1', quoteOut: '1', tokenFee: '0', actualOut: null, leftover: null } });
  const records = Object.freeze([plain, combined]);
  expect(filterMoves(records, renamed, 'move', 'pDeX tUSDT')).toEqual([combined]);
  expect(filterMoves(records, renamed, 'all', 'POLKA')).toEqual([combined]);
  expect(filterMoves(records, renamed, 'all', ' \t\n ')).toEqual([plain, combined]);
  expect(records).toEqual([plain, combined]);
});

test('search terms must belong to the same record, and filtering preserves the caller’s order', () => {
  const first = savedMove({ id: 'first', hash: `0x${'aa'.repeat(32)}` }), last = savedMove({ id: 'last', hash: `0x${'bb'.repeat(32)}` });
  const records = Object.freeze([last, first]);
  expect(filterMoves(records, TESTNET, 'all', 'USDT')).toEqual([last, first]);
  expect(filterMoves(records, TESTNET, 'all', 'first bbbbb')).toEqual([]);
  expect(filterMoves(records, TESTNET, 'all', '.*')).toEqual([]);
  expect(filterLocalActivity([local], TESTNET, 'all', ' \t\n ')).toEqual([local]);
});
