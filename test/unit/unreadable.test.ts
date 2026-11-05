// Saved rows this build cannot read are set aside verbatim, never deleted
// (review "N1 fix check 2026-11-04"). The pure part: cutting a stored JSON
// array into its items exactly as written, naming why a row was refused, and
// the append-only, de-duplicated store of set-aside rows.
import { describe, expect, test } from 'vitest';
import {
  jsonItems, keepUnreadable, mergeUnreadable, partitionUnreadable, readUnreadable, reasonOf, rowsFromFile, unreadableKey,
} from '../../src/core/storage/unreadable.ts';

const KEY = unreadableKey('polkadex-testnet');
const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

describe('jsonItems', () => {
  test('returns each top-level item exactly as written, whatever it holds', () => {
    const text = ' [ {"a":"x,]}\\"[{"} , [1,[2,3]],\n"s\\\\" ,12345678901234567890, null ,{"n":{"m":[{}]}}] ';
    const items = jsonItems(text)!;
    expect(items).toEqual(['{"a":"x,]}\\"[{"}', '[1,[2,3]]', '"s\\\\"', '12345678901234567890', 'null', '{"n":{"m":[{}]}}']);
    expect(items).toHaveLength((JSON.parse(text) as unknown[]).length);
    expect(jsonItems('[]')).toEqual([]);
    expect(jsonItems(' [ ] ')).toEqual([]);
  });
  test('null for anything that is not one JSON array', () => {
    expect(jsonItems('{"a":1}')).toBeNull();
    expect(jsonItems('[1,2')).toBeNull();
    expect(jsonItems('')).toBeNull();
  });
});

describe('reasonOf', () => {
  test('names why a row was refused', () => {
    expect(reasonOf('x'.repeat(11), 'g', 10)).toBe('tooLarge');
    expect(reasonOf('{nope', 'g')).toBe('notJson');
    expect(reasonOf('{"network":"h"}', 'g')).toBe('otherChain');
    expect(reasonOf('{"network":"g"}', 'g')).toBe('invalid');
    expect(reasonOf('{"network":"h"}', null)).toBe('invalid');
    expect(reasonOf('"junk"', 'g')).toBe('invalid');
    expect(reasonOf('null', 'g')).toBe('invalid');
    expect(reasonOf('[]', 'g')).toBe('invalid');
  });
});

describe('the store of set-aside rows', () => {
  test('appends only rows it does not already hold (same key and same text), and stamps when each was first seen', () => {
    const s = store();
    expect(readUnreadable(s, 'polkadex-testnet', 1)).toEqual([]);
    expect(keepUnreadable(s, 'polkadex-testnet', [], 1)).toBe(0);
    expect(s.m.has(KEY)).toBe(false);
    expect(keepUnreadable(s, 'polkadex-testnet', [{ key: 'k', raw: 'a', reason: 'invalid' }, { key: 'k', raw: 'a', reason: 'invalid' }, { key: 'j', raw: 'a', reason: 'notJson' }], 5)).toBe(2);
    expect(keepUnreadable(s, 'polkadex-testnet', [{ key: 'k', raw: 'a', reason: 'other' }, { key: 'k', raw: 'b', reason: 'invalid', firstSeen: 2 }], 9)).toBe(3);
    expect(readUnreadable(s, 'polkadex-testnet', 1)).toEqual([
      { key: 'k', raw: 'a', reason: 'invalid', firstSeen: 5 }, { key: 'j', raw: 'a', reason: 'notJson', firstSeen: 5 }, { key: 'k', raw: 'b', reason: 'invalid', firstSeen: 2 },
    ]);
  });
  test('a damaged store of set-aside rows is itself kept as a row, never written over', () => {
    const s = store({ [KEY]: '[{"key":"k","raw":"a","reason":"invalid","firstSeen":1}' });
    expect(readUnreadable(s, 'polkadex-testnet', 4)).toEqual([{ key: KEY, raw: '[{"key":"k","raw":"a","reason":"invalid","firstSeen":1}', reason: 'notJson', firstSeen: 4 }]);
    keepUnreadable(s, 'polkadex-testnet', [{ key: 'k', raw: 'b', reason: 'invalid' }], 4);
    expect(JSON.parse(s.m.get(KEY)!)[0].raw).toBe('[{"key":"k","raw":"a","reason":"invalid","firstSeen":1}');
    const odd = store({ [KEY]: '[{"key":"k"}, 7]' });
    expect(readUnreadable(odd, 'polkadex-testnet', 4)).toEqual([
      { key: KEY, raw: '{"key":"k"}', reason: 'invalid', firstSeen: 4 }, { key: KEY, raw: '7', reason: 'invalid', firstSeen: 4 },
    ]);
  });
  test('read and write failures are thrown to the caller, never swallowed', () => {
    const denied = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    expect(() => readUnreadable(denied, 'polkadex-testnet', 1)).toThrow('denied');
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(() => keepUnreadable(full, 'polkadex-testnet', [{ key: 'k', raw: 'a', reason: 'invalid' }], 1)).toThrow('QuotaExceededError');
  });
  test('mergeUnreadable reports what it added', () => {
    const r = mergeUnreadable([{ key: 'k', raw: 'a', reason: 'invalid', firstSeen: 1 }], [{ key: 'k', raw: 'a', reason: 'invalid' }, { key: 'k', raw: 'c', reason: 'invalid' }], 3);
    expect(r).toEqual({ list: [{ key: 'k', raw: 'a', reason: 'invalid', firstSeen: 1 }, { key: 'k', raw: 'c', reason: 'invalid', firstSeen: 3 }], added: 1 });
  });
});

describe('files', () => {
  test('rows from an exported file come back as they were; anything else in those fields is kept, wrapped', () => {
    expect(rowsFromFile(undefined, 'movesUnreadable', 1)).toEqual([]);
    expect(rowsFromFile({ not: 'a list' }, 'movesUnreadable', 1)).toEqual([{ key: 'file:movesUnreadable', raw: '{"not":"a list"}', reason: 'invalid', firstSeen: 1 }]);
    expect(rowsFromFile([
      { key: 'k', raw: 'a', reason: 'invalid', firstSeen: 2 }, { key: 'k', raw: 'b' }, { key: 'k', raw: 'c', reason: 5, firstSeen: -1 }, 'x',
    ], 'movesUnreadable', 1)).toEqual([
      { key: 'k', raw: 'a', reason: 'invalid', firstSeen: 2 }, { key: 'k', raw: 'b', reason: 'invalid', firstSeen: 1 },
      { key: 'k', raw: 'c', reason: 'invalid', firstSeen: 1 }, { key: 'file:movesUnreadable', raw: '"x"', reason: 'invalid', firstSeen: 1 },
    ]);
  });
  test('rows are filed by the store they came from', () => {
    const row = (key: string) => ({ key, raw: 'r', reason: 'invalid', firstSeen: 1 });
    const list = [row('polkapool:v2:n:moves'), row('polkapool:v1:n:move'), row('polkapool:v1:n:journey'), row('polkapool:v1:n:activity'), row(KEY), row('file:movesUnreadable')];
    expect(partitionUnreadable(list)).toEqual({
      movesUnreadable: [list[0], list[1], list[5]], journeysUnreadable: [list[2]], activityUnreadable: [list[3]], otherUnreadable: [list[4]],
    });
    expect(partitionUnreadable([])).toEqual({});
  });
});
