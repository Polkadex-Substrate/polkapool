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
  // Network names also participate in literal partial matching: POLKA now
  // matches Polkadex as well as the configured token symbol.
  expect(filterMoves(records, renamed, 'all', 'POLKA')).toEqual([plain, combined]);
  const distinct = { ...renamed, assets: { ...renamed.assets, PDEX: { ...renamed.assets.PDEX, symbol: 'SPECIAL' } } };
  expect(filterMoves(records, distinct, 'all', 'SPECIAL')).toEqual([combined]);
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

test('local activity matches the configured network name and identifier, combined with references', () => {
  const net = { ...TESTNET, label: 'Local Test Chain' };
  for (const query of ['LOCAL TEST CHAIN', TESTNET.id, 'Local abcd1234']) {
    expect(filterLocalActivity([local], net, 'all', query)).toEqual([local]);
  }
  expect(filterLocalActivity([local], net, 'all', 'Sepolia')).toEqual([]);
});
test.each(['in', 'out'] as const)('%s moves match both configured network names with existing search terms', (direction) => {
  const net = { ...TESTNET, label: 'Local Test Chain', bridge: { ...TESTNET.bridge!, chainName: 'Remote Test Chain' } };
  const record = savedMove({ form: { direction, asset: 'USDT', text: '1', recipient: ALICE } });
  for (const query of ['Local Test Chain', TESTNET.id, 'REMOTE TEST CHAIN', 'Remote USDT', 'local remote']) {
    expect(filterMoves([record], net, 'move', query)).toEqual([record]);
  }
  expect(filterMoves([record], net, 'pool', 'Remote')).toEqual([]);
  expect(filterMoves([record], net, 'all', 'Sepolia')).toEqual([]);
});
test('moves without bridge config still match the local network without inventing a remote name', () => {
  const net = { ...TESTNET, label: 'Local Test Chain', bridge: null }, record = savedMove();
  expect(filterMoves([record], net, 'all', 'Local Test Chain')).toEqual([record]);
  expect(filterMoves([record], net, 'all', 'undefined')).toEqual([]);
});

test.each(['poolAdd', 'poolRemove'] as const)('%s matches only its pool operation and still combines search terms', (kind) => {
  const add = { ...local, id: 'deposit', kind: 'poolAdd' as const }, remove = { ...local, id: 'withdrawal', kind: 'poolRemove' as const };
  const records = Object.freeze([remove, local, add]); const wanted = kind === 'poolAdd' ? add : remove;
  expect(filterLocalActivity(records, TESTNET, kind, '')).toEqual([wanted]);
  expect(filterLocalActivity(records, TESTNET, kind, `${TESTNET.label} ${wanted.id}`)).toEqual([wanted]);
  expect(filterLocalActivity(records, TESTNET, kind, 'no-matches')).toEqual([]);
  expect(filterMoves([savedMove()], TESTNET, kind, '')).toEqual([]);
  expect(filterLocalActivity(records, TESTNET, 'pool', '')).toEqual([remove, add]);
});

test.each(['moveIn', 'moveOut', 'approval'] as const)('%s selects only its bridge action, keeping approvals distinct from transfers', (kind) => {
  const outgoing = savedMove({ id: 'outgoing' });
  const incoming = savedMove({ id: 'incoming', sender: ETH, recipient: ALICE, form: { direction: 'in', asset: 'USDT', text: '1', recipient: ALICE } });
  const approval = { ...incoming, id: 'approval', approval: true };
  const records = Object.freeze([outgoing, approval, incoming]);
  const wanted = kind === 'moveIn' ? incoming : kind === 'moveOut' ? outgoing : approval;
  expect(filterMoves(records, TESTNET, kind, '')).toEqual([wanted]);
  expect(filterMoves(records, TESTNET, kind, `Sepolia USDT ${wanted.id}`)).toEqual([wanted]);
  expect(filterMoves(records, TESTNET, kind, 'no-match')).toEqual([]);
  expect(filterLocalActivity([local], TESTNET, kind, '')).toEqual([]);
  expect(filterMoves(records, TESTNET, 'move', '')).toEqual(records);
});

test.each(['pending', 'completed', 'stopped'] as const)('local status %s treats inclusion and uncertain outcomes as pending', (status) => {
  const states = ['built', 'signing', 'broadcast', 'inBlock', 'unconfirmed', 'finalized', 'rejected', 'failed', 'invalid', 'dropped'] as const;
  const records = states.map((state) => ({ ...local, id: state, state }));
  const wanted = status === 'pending' ? states.slice(0, 5) : status === 'completed' ? ['finalized'] : states.slice(6);
  expect(filterLocalActivity(records, TESTNET, 'all', '', status).map((r) => r.id)).toEqual(wanted);
  expect(filterLocalActivity(records, TESTNET, 'move', '', status)).toEqual([]);
  expect(filterLocalActivity(records, TESTNET, 'all', 'no-match', status)).toEqual([]);
});
test.each(['pending', 'completed', 'stopped'] as const)('bridge status %s keeps unknown outcomes pending and approvals distinct', (status) => {
  const states = ['unknown', 'source', 'delivery', 'delivered', 'approved', 'failed'] as const;
  const records = states.map((state) => savedMove({ id: state, state, approval: state === 'approved' }));
  const wanted = status === 'pending' ? states.slice(0, 3) : status === 'completed' ? states.slice(3, 5) : ['failed'];
  expect(filterMoves(records, TESTNET, 'all', '', status).map((r) => r.id)).toEqual(wanted);
  expect(filterMoves(records, TESTNET, 'swap', '', status)).toEqual([]);
  expect(filterMoves(records, TESTNET, 'all', 'no-match', status)).toEqual([]);
});

test('oldest-first local results preserve equal-time order and do not mutate history', () => {
  const newest = { ...local, id: 'newest', createdMs: 30 }, first = { ...local, id: 'first', createdMs: 10 }, second = { ...local, id: 'second', createdMs: 10 };
  const records = Object.freeze([newest, first, second]);
  expect(filterLocalActivity(records, TESTNET, 'swap', '', 'all', 'oldest').map((r) => r.id)).toEqual(['first', 'second', 'newest']);
  expect(filterLocalActivity(records, TESTNET, 'swap', '', 'all', 'newest')).toEqual([newest, first, second]);
  expect(records).toEqual([newest, first, second]);
  expect(filterLocalActivity(records, TESTNET, 'swap', 'newest', 'all', 'oldest')).toEqual([newest]);
});
test('oldest-first moves sort matching results without changing history or equal-time order', () => {
  const newest = savedMove({ id: 'newest', created: 30 }), first = savedMove({ id: 'first', created: 10 }), second = savedMove({ id: 'second', created: 10 });
  const records = Object.freeze([newest, first, second]);
  expect(filterMoves(records, TESTNET, 'move', '', 'pending', 'oldest').map((r) => r.id)).toEqual(['first', 'second', 'newest']);
  expect(filterMoves(records, TESTNET, 'move', '', 'all', 'newest')).toEqual([newest, first, second]);
  expect(records).toEqual([newest, first, second]);
  expect(filterMoves(records, TESTNET, 'move', 'newest', 'all', 'oldest')).toEqual([newest]);
});
