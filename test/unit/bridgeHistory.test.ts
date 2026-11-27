import { expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { parseMoves, encodeMoves, movesForAccount } from '../../src/features/bridge/history.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { readJourney } from '../../src/features/bridge/journey.ts';

const hash = (b: Uint8Array) => blake2AsU8a(b, 512), owner = encodeSs58(new Uint8Array(32).fill(7), hash);
const eth = `0x${'11'.repeat(20)}`, txHash = `0x${'22'.repeat(32)}`;
const row = () => ({ id: 'first', network: TESTNET.genesisHash, form: { direction: 'in', asset: 'PDEX', text: '1', recipient: '' },
  sender: eth, recipient: owner, amount: '100', received: '100', route: { asset: 'PDEX', assetId: '0', contract: eth, localDecimals: 12, evmDecimals: 18, tokenFee: '0', collector: owner, spec: 394 },
  created: 1, firstBlock: 10, hash: txHash, commitment: txHash, callHex: '0x4800', approval: false, state: 'delivered',
  evmTx: { from: eth, to: eth, data: '0x4800', value: '0x0' } });
const patch = (base: any, path: string, value: unknown) => { const parts = path.split('.'); let target = base; for (const p of parts.slice(0, -1)) target = target[p]; target[parts.at(-1)!] = value; return base; };
test('display sorting is deterministic for equal timestamps, stable for equal identities and never mutates history', () => {
  const a = savedMove({ id: 'a' }), z = savedMove({ id: 'z' }), duplicate = savedMove({ id: 'a', state: 'failed' });
  const records = Object.freeze([a, z, duplicate]);
  const selected = movesForAccount(records, owner, hash);
  expect(selected).toEqual([a, duplicate, z]);
  expect(selected[0]).toBe(a); expect(selected[1]).toBe(duplicate);
  expect(records).toEqual([a, z, duplicate]);
});
test('history roundtrips both directions and never trusts saved completion or commitments', () => {
  const inbound = row();
  const outbound = { ...inbound, id: 'second', form: { ...inbound.form, direction: 'out' }, sender: owner, recipient: eth, evmTx: null, hash: null, state: 'failed' };
  const result = parseMoves(JSON.stringify([inbound, outbound, inbound]), TESTNET);
  expect(result.rejected).toBe(0); expect(result.records).toHaveLength(2);
  expect(result.records.map((r) => [r.state, r.commitment])).toEqual([['source', null], ['failed', null]]);
  expect(parseMoves(encodeMoves(result.records), TESTNET).records).toEqual(result.records);
  expect(parseMoves(JSON.stringify({ ...inbound, hash: null, state: 'unknown' }), TESTNET).records[0]?.state).toBe('unknown');
});
test.each([
  ['network', 'wrong'], ['id', 1], ['id', ''], ['state', 'bad'], ['created', -1], ['firstBlock', 1.5], ['approval', 1],
  ['form', null], ['route', []], ['form.direction', 'sideways'], ['form.asset', 'DOT'], ['form.text', null], ['form.text', '1'.repeat(101)], ['form.recipient', 1], ['form.recipient', 'a'.repeat(61)],
  ['amount', 1], ['amount', '-1'], ['received', 1], ['received', '01'], ['callHex', 1], ['callHex', '0x1'], ['callHex', `0x${'ab'.repeat(5000)}`],
  ['hash', 1], ['hash', '0x00'], ['commitment', 1], ['commitment', '0x00'], ['route.asset', 'USDT'], ['route.assetId', '1'], ['route.localDecimals', 9],
  ['route.evmDecimals', -1], ['route.evmDecimals', 31], ['route.spec', '394'], ['route.contract', 1], ['route.contract', 'bad'], ['route.collector', 'bad'], ['route.tokenFee', 1], ['route.tokenFee', '-1'],
  ['sender', 'bad'], ['recipient', 'bad'], ['evmTx', null], ['evmTx.from', eth.replace(/1/g, '3')], ['evmTx.to', 'bad'], ['evmTx.to', [eth]], ['evmTx.data', '0x4801'], ['evmTx.value', 1], ['evmTx.value', '0xz'],
] as const)('history rejects invalid %s = %s', (path, value) => {
  expect(parseMoves(JSON.stringify(patch(row(), path, value)), TESTNET)).toEqual({ records: [], rejected: 1, duplicates: 0, otherNetwork: path === 'network' ? 1 : 0 });
});
test('outbound records cannot contain approvals or EVM transactions; input is bounded', () => {
  const r = { ...row(), form: { ...row().form, direction: 'out' }, sender: owner, recipient: eth, evmTx: null };
  expect(parseMoves(JSON.stringify({ ...r, approval: true }), TESTNET).rejected).toBe(1);
  expect(parseMoves(JSON.stringify({ ...r, evmTx: row().evmTx }), TESTNET).rejected).toBe(1);
  expect(parseMoves(JSON.stringify({ ...r, recipient: [eth] }), TESTNET).rejected).toBe(1);
  for (const text of ['null', '[]x', '[null,[],2]', ' '.repeat(2_000_001)]) expect(parseMoves(text, TESTNET).records).toEqual([]);
});
const journey = () => ({ network: TESTNET.genesisHash, checkpoint: { id: 'swap1', account: owner, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: txHash, firstBlock: 1 }, form: { direction: 'out', asset: 'USDT', text: '1', recipient: eth } });
test('journey parser keeps only the identifiers needed for chain verification', () => {
  expect(readJourney(JSON.stringify({ ...journey(), received: '999999999' }), TESTNET, hash)).toEqual({ checkpoint: journey().checkpoint, form: journey().form });
  expect(readJourney(JSON.stringify(patch(journey(), 'checkpoint.hash', null)), TESTNET, hash)?.checkpoint.hash).toBeNull();
  for (const s of ['null', '{}', '{bad', ' '.repeat(20001)]) expect(readJourney(s, TESTNET, hash)).toBeNull();
});
test.each([
  ['network', 'bad'], ['checkpoint', null], ['form', null], ['checkpoint.id', 1], ['checkpoint.id', ''], ['checkpoint.account', null], ['checkpoint.account', 'bad'],
  ['checkpoint.from', 'DOT'], ['checkpoint.to', 'DOT'], ['checkpoint.from', 'USDT'], ['checkpoint.callHex', 1], ['checkpoint.callHex', '0x1'], ['checkpoint.callHex', `0x${'ab'.repeat(5000)}`],
  ['checkpoint.hash', 1], ['checkpoint.hash', '0x00'], ['checkpoint.firstBlock', 0.5], ['checkpoint.firstBlock', -1], ['form.direction', 'in'], ['form.asset', 'PDEX'],
  ['form.text', null], ['form.text', '1'.repeat(101)], ['form.recipient', null], ['form.recipient', 'a'.repeat(61)],
] as const)('journey rejects invalid %s', (path, value) => {
  expect(readJourney(JSON.stringify(patch(journey(), path, value)), TESTNET, hash)).toBeNull();
});
