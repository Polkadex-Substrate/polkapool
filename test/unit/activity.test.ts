// Activity v1 (PRD FR-H1 to FR-H4, LLD 3.9 persistence, 9.1 "activity"):
// validation, trimming that never drops an in-progress record, import and
// export, storage failures as values, support codes and copy details.

import { describe, expect, test } from 'vitest';
import {
  ACTIVITY_CAP, activityKey, detailLines, dismissible, exportActivity, forAccount, isFinished, markStuck, mergeImport, needsRecheck,
  parseActivity, readStored, remove, STUCK_FLOOR_MS, stuckAfterMs, supportCodeOf, trim, upsert, validRecord, writeStored, type ActivityRecord,
} from '../../src/core/activity/activity.ts';

const ACCOUNT = 'esnNMVWvaZ7KMRdxEPjwJRmfo1QLQ8rx6gZTjLNaTM5dbifPw';
const HASH = `0x${'ab'.repeat(32)}`;

function rec(o: Partial<ActivityRecord> & { n?: number } = {}): ActivityRecord {
  const n = o.n ?? 1;
  const { n: _n, ...rest } = o;
  void _n;
  return {
    v: 1, id: n.toString(16).padStart(8, '0'), network: 'polkadex-testnet', account: ACCOUNT, kind: 'swap',
    createdMs: 1_000 + n, updatedMs: 1_000 + n, state: 'finalized',
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: HASH, sentBlock: 100 }],
    amounts: { in: '10000000000000', outMin: '1777652' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
    appCommit: 'abc123', supportCode: HASH.slice(0, 10), ...rest,
  };
}

describe('records', () => {
  test('a valid record survives a JSON round trip; key per network', () => {
    const r = rec();
    expect(validRecord(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(activityKey('polkadex-testnet')).toBe('polkapool:v1:polkadex-testnet:activity');
    const full = rec({ legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed', txHash: HASH, blockHash: HASH, blockNumber: 7, sentBlock: 5, error: { code: 'x.Y', copyKey: 'err.unexpected.main' } }] });
    expect(validRecord(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });
  test.each([
    ['not an object', 5], ['array', []], ['version', { ...rec(), v: 2 }], ['id', { ...rec(), id: 'XYZ' }], ['network', { ...rec(), network: 'eth' }],
    ['account', { ...rec(), account: 'short' }], ['kind', { ...rec(), kind: 'move' }], ['created', { ...rec(), createdMs: -1 }],
    ['state', { ...rec(), state: 'weird' }], ['legs', { ...rec(), legs: [] }], ['leg null', { ...rec(), legs: [null] }],
    ['leg chain', { ...rec(), legs: [{ ...rec().legs[0], chain: 'ethereum' }] }], ['leg hash', { ...rec(), legs: [{ ...rec().legs[0], txHash: '0x12' }] }],
    ['leg block hash', { ...rec(), legs: [{ ...rec().legs[0], blockHash: 7 }] }], ['leg number', { ...rec(), legs: [{ ...rec().legs[0], blockNumber: 1.5 }] }],
    ['leg sent', { ...rec(), legs: [{ ...rec().legs[0], sentBlock: -1 }] }], ['leg error', { ...rec(), legs: [{ ...rec().legs[0], error: { code: 1 } }] }],
    ['leg error null', { ...rec(), legs: [{ ...rec().legs[0], error: null }] }], ['leg error long', { ...rec(), legs: [{ ...rec().legs[0], error: { code: 'x'.repeat(81), copyKey: 'k' } }] }],
    ['amounts array', { ...rec(), amounts: [] }], ['amounts null', { ...rec(), amounts: null }], ['amount text', { ...rec(), amounts: { in: '1.5' } }],
    ['amount key', { ...rec(), amounts: { 'in-x': '1' } }], ['pair', { ...rec(), pair: { from: 'PDEX', to: 'PDEX', kind: 'exactIn' } }],
    ['pair kind', { ...rec(), pair: { from: 'PDEX', to: 'USDT', kind: 'x' } }], ['no pair', { ...rec(), pair: undefined }],
    ['commit', { ...rec(), appCommit: 'x'.repeat(41) }], ['support code', { ...rec(), supportCode: 'abc' }],
  ])('rejects a malformed record: %s', (_name, bad) => {
    expect(validRecord(bad)).toBeNull();
  });
  test('parse drops and counts malformed records; garbage gives nothing', () => {
    expect(parseActivity(JSON.stringify([rec({ n: 1 }), { junk: 1 }, rec({ n: 2 })]))).toMatchObject({ rejected: 1 });
    expect(parseActivity(JSON.stringify([rec({ n: 1 }), rec({ n: 2 })])).records.map((r) => r.id)).toEqual(['00000002', '00000001']);
    expect(parseActivity('{oops')).toEqual({ records: [], rejected: 1 });
    expect(parseActivity('{}')).toEqual({ records: [], rejected: 1 });
    expect(parseActivity(null)).toEqual({ records: [], rejected: 0 });
  });
  test('support code: first 10 characters of the network record, else of the local id', () => {
    expect(supportCodeOf(HASH, 'deadbeef')).toBe(HASH.slice(0, 10));
    expect(supportCodeOf(undefined, 'deadbeef01')).toBe('0xdeadbeef');
    expect(supportCodeOf('0x12', 'deadbeef01')).toBe('0xdeadbeef');
  });
});

describe('trimming never drops an in-progress record (UX rule 4.6)', () => {
  test('the oldest finished records go first', () => {
    const list = [rec({ n: 1, state: 'broadcast' }), rec({ n: 2 }), rec({ n: 3 }), rec({ n: 4 })];
    expect(trim(list, 3).map((r) => r.id)).toEqual(['00000004', '00000003', '00000001']);
    expect(trim(list, 10).length).toBe(4);
  });
  test('records started at the same moment sort by id, stably', () => {
    const a = rec({ n: 1, createdMs: 7 });
    const b = rec({ n: 2, createdMs: 7 });
    expect(trim([b, a, a], 10).map((r) => r.id)).toEqual(['00000001', '00000001', '00000002']);
    expect(trim([a, b], 10).map((r) => r.id)).toEqual(['00000001', '00000002']);
  });
  test('when everything is in progress, nothing is dropped', () => {
    const list = [1, 2, 3].map((n) => rec({ n, state: 'signing' }));
    expect(trim(list, 1).length).toBe(3);
  });
  test('upsert replaces by id and keeps newest first; cap is 500', () => {
    let list: ActivityRecord[] = [];
    list = upsert(list, rec({ n: 1, state: 'signing' }));
    list = upsert(list, rec({ n: 2 }));
    list = upsert(list, rec({ n: 1, state: 'finalized', updatedMs: 5_000 }));
    expect(list.map((r) => [r.id, r.state])).toEqual([['00000002', 'finalized'], ['00000001', 'finalized']]);
    expect(ACTIVITY_CAP).toBe(500);
    const many = Array.from({ length: 502 }, (_, i) => rec({ n: i + 1 }));
    expect(upsert(many.slice(1), many[0]!).length).toBe(500);
  });
  test('finished and re-check rules', () => {
    expect(isFinished(rec({ state: 'finalized' }))).toBe(true);
    expect(isFinished(rec({ state: 'inBlock' }))).toBe(false);
    expect(needsRecheck(rec({ state: 'broadcast' }))).toBe(true);
    expect(needsRecheck(rec({ state: 'signing' }))).toBe(true);
    expect(needsRecheck(rec({ state: 'unconfirmed' }))).toBe(true);
    expect(needsRecheck(rec({ state: 'inBlock' }))).toBe(true);
    expect(needsRecheck(rec({ state: 'finalized' }))).toBe(false);
    expect(needsRecheck(rec({ state: 'broadcast', legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast' }] }))).toBe(false);
  });
});

describe('records stuck before the wallet answered (M2 review)', () => {
  const stuck = (state: 'built' | 'signing', updatedMs: number, txHash?: string): ActivityRecord => rec({
    state, updatedMs, legs: [{ chain: 'polkadex', kind: 'swap', state, sentBlock: 100, ...(txHash ? { txHash } : {}) }],
  });
  const AFTER = stuckAfterMs(64, 12_000);
  test('the window is the mortality window, never under ten minutes', () => {
    expect(AFTER).toBe(768_000);
    expect(stuckAfterMs(10, 12_000)).toBe(STUCK_FLOOR_MS);
  });
  test('built or signing with no hash, past the window: unconfirmed, "check your wallet", dismissible', () => {
    for (const st of ['built', 'signing'] as const) {
      const r = stuck(st, 0);
      expect(markStuck(r, AFTER - 1, AFTER)).toBeNull();
      const m = markStuck(r, AFTER, AFTER)!;
      expect(m).toMatchObject({ state: 'unconfirmed', updatedMs: AFTER, legs: [{ state: 'unconfirmed', note: 'noHash' }] });
      expect(dismissible(m)).toBe(true);
      expect(needsRecheck(m)).toBe(false);
      expect(validRecord(JSON.parse(JSON.stringify(m)))).toEqual(m); // survives a reload
    }
  });
  test('a record with a hash, or past signing, is never marked stuck', () => {
    expect(markStuck(stuck('signing', 0, HASH), 10 * AFTER, AFTER)).toBeNull();
    expect(markStuck(rec({ state: 'broadcast', updatedMs: 0 }), 10 * AFTER, AFTER)).toBeNull();
    expect(dismissible(rec({ state: 'unconfirmed' }))).toBe(false);
  });
  test('remove drops one record by id; a bad note is rejected on load', () => {
    expect(remove([rec({ n: 1 }), rec({ n: 2 })], rec({ n: 1 }).id).map((r) => r.id)).toEqual([rec({ n: 2 }).id]);
    const bad = JSON.parse(JSON.stringify(rec())) as { legs: Array<Record<string, unknown>> };
    bad.legs[0]!.note = 'whatever';
    expect(validRecord(bad)).toBeNull();
  });
});

describe('import and export (FR-H1, moving records between origins)', () => {
  test('round trip; unknown ids added, known ids keep the newer copy, other networks refused', () => {
    const mine = [rec({ n: 1, state: 'broadcast', updatedMs: 10 })];
    const text = exportActivity([rec({ n: 1, state: 'finalized', updatedMs: 20 }), rec({ n: 2 }), rec({ n: 3, network: 'polkadex' })]);
    const m = mergeImport(mine, text, 'polkadex-testnet');
    expect(m.added).toBe(1);
    expect(m.rejected).toBe(1);
    expect(m.records.find((r) => r.id === '00000001')?.state).toBe('finalized');
    const older = mergeImport([rec({ n: 1, updatedMs: 99 })], exportActivity([rec({ n: 1, updatedMs: 5, state: 'failed' })]), 'polkadex-testnet');
    expect(older.records[0]?.updatedMs).toBe(99);
    expect(mergeImport([], 'not json', 'polkadex-testnet')).toMatchObject({ added: 0, rejected: 1 });
  });
});

describe('storage failures are values (Safari private mode, full quota)', () => {
  const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
  test('read and write never throw', () => {
    expect(readStored(throwing, 'polkadex-testnet')).toEqual({ records: [], rejected: 0, readable: false });
    expect(writeStored(throwing, 'polkadex-testnet', [rec()])).toBe(false);
    expect(readStored(null, 'polkadex-testnet').readable).toBe(false);
    expect(writeStored(null, 'polkadex-testnet', [])).toBe(false);
  });
  test('a working storage round trip', () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    expect(writeStored(s, 'polkadex-testnet', [rec()])).toBe(true);
    expect(readStored(s, 'polkadex-testnet')).toMatchObject({ records: [rec()], readable: true });
  });
});

describe('per account and copy details (FR-H4)', () => {
  test('filters by key through the comparator', () => {
    const list = [rec({ n: 1 }), rec({ n: 2, account: 'esOTHERaccountxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' })];
    expect(forAccount(list, ACCOUNT, (a, b) => a === b).length).toBe(1);
  });
  test('details: network, account, code, hashes, amounts, version; no secrets', () => {
    const r = rec({ legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed', txHash: HASH, blockHash: HASH, blockNumber: 9, error: { code: 'assetConversion.Overflow', copyKey: 'err.overflow.main' } }] });
    const lines = detailLines(r);
    const keys = lines.map(([k]) => k);
    expect(keys).toEqual(expect.arrayContaining(['details.network', 'details.account', 'details.supportCode', 'details.txHash', 'details.blockHash', 'details.blockNumber', 'details.error', 'details.amount.in', 'details.amount.outMin', 'details.appCommit']));
    expect(lines.find(([k]) => k === 'details.error')?.[1]).toBe('assetConversion.Overflow');
    expect(detailLines(rec({ legs: [{ chain: 'polkadex', kind: 'swap', state: 'signing' }] })).some(([k]) => k === 'details.txHash')).toBe(false);
  });
});
