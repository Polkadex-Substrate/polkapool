// An Ethereum address is exactly 20 bytes (0x and 40 hex characters). Testnet
// runtime 394 does not check the length of the HFT send recipient (it is plain
// Bytes), so the app checks it everywhere one enters a move: the core check,
// the saved records and the saved journey. Chain team note, 2026-11-08.
import { describe, expect, test } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { evmAddress20, evmAddressProblem } from '../../src/core/bridge/evmAddress.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { parseMoves } from '../../src/features/bridge/history.ts';
import { readJourney } from '../../src/features/bridge/journey.ts';
import { WRONG_EVM } from '../helpers/evmAddresses.ts';

const GOOD = `0x${'ab'.repeat(20)}`;

describe('core: exactly 20 bytes', () => {
  test('0x and 40 hex characters in any letter case pass and come back lower case', () => {
    expect(evmAddress20(GOOD)).toBe(GOOD);
    expect(evmAddress20(GOOD.toUpperCase().replace('0X', '0x'))).toBe(GOOD);
    expect(evmAddressProblem('0x52908400098527886E0F7030069857D2E4169EE7')).toBeNull();
  });
  test.each(WRONG_EVM)('refuses %s', (_name, value) => {
    expect(evmAddressProblem(value)).not.toBeNull();
    expect(() => evmAddress20(value)).toThrow('move.evmAddress');
  });
  test('names the problem so the copy can say what is wrong', () => {
    expect(evmAddressProblem('')).toBe('empty');
    expect(evmAddressProblem('0x')).toBe('empty');
    expect(evmAddressProblem(undefined)).toBe('empty');
    expect(evmAddressProblem(`0x${'zz'.repeat(20)}`)).toBe('notHex');
    expect(evmAddressProblem('ab'.repeat(20))).toBe('notHex');
    expect(evmAddressProblem(`0x${'00'.repeat(12)}${'ab'.repeat(20)}`)).toBe('length');
    expect(evmAddressProblem(`0x${'ab'.repeat(19)}`)).toBe('length');
    expect(evmAddressProblem(`0x${'ab'.repeat(20)}a`)).toBe('length');
    expect(evmAddressProblem(`0x${'00'.repeat(20)}`)).toBe('zero');
  });
});

const hash = (b: Uint8Array) => blake2AsU8a(b, 512), owner = encodeSs58(new Uint8Array(32).fill(7), hash);
const txHash = `0x${'22'.repeat(32)}`;
const outRow = (o: Record<string, unknown> = {}, form: Record<string, unknown> = {}) => ({ id: 'out1', network: TESTNET.genesisHash,
  form: { direction: 'out', asset: 'USDT', text: '1', recipient: '', ...form }, sender: owner, recipient: GOOD, amount: '100', received: '100',
  route: { asset: 'USDT', assetId: '777001', contract: GOOD, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: owner, spec: 394 },
  created: 1, firstBlock: 10, hash: txHash, commitment: null, callHex: '0x4800', approval: false, state: 'source', evmTx: null, ...o });
const inRow = (o: Record<string, unknown> = {}) => ({ ...outRow({ id: 'in1', sender: GOOD, recipient: owner, route: { ...outRow().route, asset: 'PDEX', assetId: '0', localDecimals: 12, evmDecimals: 18 },
  evmTx: { from: GOOD, to: GOOD, data: '0x4800', value: '0x0' } }, { direction: 'in', asset: 'PDEX' }), ...o });

describe('restored move records', () => {
  test('a readable record keeps its 20-byte addresses', () => {
    const r = parseMoves(JSON.stringify([outRow({}, { recipient: GOOD }), inRow()]), TESTNET);
    expect(r.rejected).toBe(0);
    expect(r.records.map((x) => [x.sender, x.recipient, x.form.recipient])).toEqual([[owner, GOOD, GOOD], [GOOD, owner, '']]);
  });
  test.each(WRONG_EVM.filter(([, v]) => typeof v === 'string' && v !== ''))('refuses a record whose Ethereum recipient, sender, contract or wallet call is %s', (_name, value) => {
    for (const row of [outRow({ recipient: value }), inRow({ sender: value, evmTx: { from: value, to: GOOD, data: '0x4800', value: '0x0' } }),
      inRow({ evmTx: { from: GOOD, to: value, data: '0x4800', value: '0x0' } }), outRow({ route: { ...outRow().route, contract: value } })]) {
      expect(parseMoves(JSON.stringify(row), TESTNET)).toMatchObject({ records: [], rejected: 1 });
    }
  });
  test.each(WRONG_EVM.filter(([, v]) => typeof v === 'string' && v !== '' && v.length <= 60))('a saved typed recipient that is %s is not restored into the form', (_name, value) => {
    const r = parseMoves(JSON.stringify(outRow({}, { recipient: value })), TESTNET);
    expect(r.rejected).toBe(0); expect(r.records[0]!.form.recipient).toBe('');
  });
});

describe('restored journey', () => {
  const journey = (recipient: unknown) => JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: owner, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 },
    form: { direction: 'out', asset: 'USDT', text: '10', recipient } });
  test('an empty or 20-byte recipient reads', () => {
    expect(readJourney(journey(''), TESTNET, hash)?.form.recipient).toBe('');
    expect(readJourney(journey(GOOD), TESTNET, hash)?.form.recipient).toBe(GOOD);
  });
  test.each(WRONG_EVM.filter(([, v]) => v !== ''))('a journey whose recipient is %s is not read', (_name, value) => {
    expect(readJourney(journey(value), TESTNET, hash)).toBeNull();
  });
});
