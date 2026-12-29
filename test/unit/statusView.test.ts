// What the Status page says (FR-C2, FR-B9), decided without React.
import { describe, expect, test } from 'vitest';
import { FEATURES, type StatusBody, type StatusState } from '../../src/core/status/statusFile.ts';
import { directionView, fileView, formatUtc, helpMoveOutKey, overallView, poolStatusView, type DirectionInput, type OverallInput } from '../../src/core/status/view.ts';
import { COPY, hasCopy } from '../../src/copy/en.ts';

const body = (over: Partial<StatusBody> = {}): StatusBody => ({ v: 1, network: 'polkadex-testnet', seq: 7, issuedAt: 1_700_000_000, mode: 'normal', off: [], messageKey: null, ...over });
const verified = (over: Partial<StatusBody> = {}): StatusState => ({ kind: 'verified', body: body(over) });
const base: DirectionInput = { configured: true, flag: true, capable: true, allowed: true, status: verified(), feature: 'moveIn' };

describe('directionView: open, paused, not available, or not known yet, each with its reason', () => {
  test('open', () => expect(directionView(base)).toEqual({ kind: 'open', whyKey: 'status.dir.why.open' }));
  test('no transfer setup on this network (mainnet today) is not available, before anything else', () => {
    expect(directionView({ ...base, configured: false, flag: false, capable: false, allowed: false })).toEqual({ kind: 'unavailable', whyKey: 'status.dir.why.network' });
  });
  test('a flag that is off in this build is not available', () => {
    expect(directionView({ ...base, flag: false })).toEqual({ kind: 'unavailable', whyKey: 'status.dir.why.off' });
  });
  test('no connection yet: not known; runtime without the feature: needs the upgrade', () => {
    expect(directionView({ ...base, capable: null })).toEqual({ kind: 'unknown', whyKey: 'status.dir.why.connecting' });
    expect(directionView({ ...base, capable: false })).toEqual({ kind: 'unavailable', whyKey: 'status.dir.why.upgrade' });
  });
  test('closed by the signed status: unverified, halted, switched off, or just refreshing', () => {
    expect(directionView({ ...base, allowed: false, status: { kind: 'unverified', reason: 'unreachable' } })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.unverified' });
    expect(directionView({ ...base, allowed: false, status: verified({ mode: 'halt' }) })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.halt' });
    expect(directionView({ ...base, allowed: false, status: verified({ mode: 'maintenance', off: ['moveIn'] }) })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.switch' });
    expect(directionView({ ...base, allowed: false, status: verified({ off: ['moveOut'] }) })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.refresh' });
  });
  test('every reason has copy', () => {
    for (const k of ['open', 'network', 'off', 'connecting', 'upgrade', 'unverified', 'halt', 'switch', 'refresh']) expect(hasCopy(`status.dir.why.${k}`)).toBe(true);
    for (const k of ['open', 'paused', 'unavailable']) expect(hasCopy(`status.dir.${k}`)).toBe(true);
  });
});

describe('overallView: the first line of Status (#522)', () => {
  const all = { swap: true, poolAdd: true, moveIn: true, moveOut: true, routeBuy: true, routeSell: true };
  const none = { swap: false, poolAdd: false, moveIn: false, moveOut: false, routeBuy: false, routeSell: false };
  const up: OverallInput = { connection: 'up', status: verified(), recent: true, signing: true, swapReady: true, pool: 'value', allowed: all, moveIn: 'open', moveOut: 'open' };
  const closed = { allowed: none, moveIn: 'paused', moveOut: 'paused' } as const;
  const country = (listed: string[], code?: string): StatusState => ({ ...verified({ blockedCountries: listed }), ...(code ? { country: code } : {}) }) as StatusState;
  const unverified = (reason: string) => ({ kind: 'unverified', reason }) as StatusState;
  test.each([
    ['everything read and open', {}, 'open', 'ok', []],
    ['offline wins over everything', { connection: 'down', ...closed }, 'offline', 'bad', []],
    ['connecting', { connection: 'starting' }, 'checking', 'wait', []],
    ['status file not read yet', { status: unverified('notYetRead'), ...closed }, 'checking', 'wait', []],
    ['no status keys on this network', { status: unverified('noKeys'), ...closed }, 'notSetUp', 'bad', []],
    ['a development build without keys, where no answer is ever recent', { status: unverified('noKeys'), recent: false }, 'open', 'ok', []],
    ['status file could not be read', { status: unverified('unreachable'), ...closed }, 'unverified', 'bad', []],
    ['country on the list', { status: country(['IN'], 'IN'), ...closed }, 'country', 'bad', []],
    ['country not known', { status: country(['IN']), ...closed }, 'countryUnknown', 'bad', []],
    ['an old answer', { recent: false, ...closed }, 'checking', 'wait', []],
    ['approvals still checked', { signing: null }, 'checking', 'wait', []],
    ['no approvals', { signing: false }, 'approvals', 'bad', []],
    ['pool still loading', { pool: 'loading' }, 'checking', 'wait', []],
    ['one direction not known', { moveIn: 'unknown' }, 'checking', 'wait', []],
    ['the other direction not known', { moveOut: 'unknown' }, 'checking', 'wait', []],
    ['the pool could not be read', { pool: 'unknown' }, 'poolUnknown', 'wait', []],
    ['no pool', { pool: 'none' }, 'some', 'bad', ['swap']],
    ['a runtime that cannot swap', { swapReady: false }, 'some', 'bad', ['swap']],
    ['swaps off: its routes are not named', { allowed: { ...all, swap: false, routeBuy: false } }, 'some', 'bad', ['swap']],
    ['pool deposits off', { allowed: { ...all, poolAdd: false } }, 'some', 'bad', ['poolAdd']],
    ['one direction off: its route is not named, the other is', { allowed: { ...all, moveIn: false, routeBuy: false, routeSell: false }, moveIn: 'paused' }, 'some', 'bad', ['moveIn', 'routeSell']],
    ['one route off', { allowed: { ...all, routeBuy: false } }, 'some', 'bad', ['routeBuy']],
    ['both routes off is not a full stop', { allowed: { ...all, routeBuy: false, routeSell: false } }, 'some', 'bad', ['routeBuy', 'routeSell']],
    ['moves not available on this network', { moveIn: 'unavailable', moveOut: 'unavailable' }, 'some', 'bad', ['moveIn', 'moveOut']],
    ['all off, with a pool that could not be read', { ...closed, pool: 'unknown' }, 'paused', 'bad', []],
    ['a halt', { status: verified({ mode: 'halt' }), ...closed }, 'paused', 'bad', []],
  ] as const)('%s', (_name, over, kind, tone, off) => {
    expect(overallView({ ...up, ...over } as OverallInput)).toEqual({ kind, tone, off });
    expect(hasCopy(`status.now.${kind}`)).toBe(true);
  });
  test('every sentence belongs to a kind above, so none is left over', () => {
    expect(Object.keys(COPY).filter((k) => k.startsWith('status.now.')).map((k) => k.slice('status.now.'.length)).sort()).toEqual(
      ['approvals', 'checking', 'country', 'countryUnknown', 'notSetUp', 'offline', 'open', 'paused', 'poolUnknown', 'some', 'unverified']);
  });
  test('it never says open while any single part is closed or not read', () => {
    const worse: Array<Partial<OverallInput>> = [{ connection: 'down' }, { connection: 'starting' }, { recent: false }, { signing: null }, { signing: false }, { swapReady: false },
      { pool: 'loading' }, { pool: 'unknown' }, { pool: 'none' }, { moveIn: 'paused' }, { moveOut: 'paused' }, { moveIn: 'unknown' }, { moveOut: 'unavailable' },
      ...FEATURES.map((f) => ({ allowed: { ...all, [f]: false }, ...(f === 'moveIn' || f === 'moveOut' ? { [f]: 'paused' } : {}) }))];
    for (const w of worse) expect(overallView({ ...up, ...w } as OverallInput).kind, JSON.stringify(w)).not.toBe('open');
  });
});

describe('fileView: mode, sequence, when it was signed, what is switched off', () => {
  test('verified', () => {
    expect(fileView(verified({ mode: 'maintenance', off: ['swap', 'moveOut'], messageKey: 'status.message.maintenance' }))).toEqual({
      kind: 'verified', mode: 'maintenance', seq: 7, signed: formatUtc(1_700_000_000), off: ['swap', 'moveOut'], messageKey: 'status.message.maintenance',
    });
  });
  test('unverified carries a copy key for every reason', () => {
    for (const reason of ['schema', 'sig', 'future', 'rollback', 'network', 'noKeys', 'unreachable', 'notYetRead', 'storage'] as const) {
      const v = fileView({ kind: 'unverified', reason });
      expect(v).toEqual({ kind: 'unverified', reasonKey: `status.file.unverified.${reason}` });
      expect(hasCopy((v as { reasonKey: string }).reasonKey)).toBe(true);
    }
  });
  test('formatUtc is a plain UTC date and minute', () => {
    expect(formatUtc(0)).toBe('1970-01-01 00:00 UTC');
    expect(formatUtc(1_700_086_400)).toBe('2023-11-15 22:13 UTC');
  });
  test('copy exists for every mode and feature', () => {
    for (const m of ['normal', 'maintenance', 'halt']) expect(hasCopy(`status.mode.${m}`)).toBe(true);
    for (const f of FEATURES) expect(hasCopy(`status.feature.${f}`)).toBe(true);
  });
});

describe('poolStatusView: loading, unknown, none, value', () => {
  const state = { reservePdex: 5n, reserveUsdt: 6n, lpSupply: 7n };
  test.each([
    [{ pool: 'unknown', state: null, headKnown: false }, { kind: 'loading' }],
    [{ pool: 'unknown', state: null, headKnown: true }, { kind: 'unknown' }],
    [{ pool: 'none', state: null, headKnown: true }, { kind: 'none' }],
    [{ pool: 'empty', state: { ...state, lpSupply: 0n }, headKnown: true }, { kind: 'none' }],
    [{ pool: 'ok', state, headKnown: true }, { kind: 'value', reservePdex: 5n, reserveUsdt: 6n }],
  ] as const)('state %#', (input, expected) => expect(poolStatusView(input)).toEqual(expected));
});

describe('helpMoveOutKey: the Help sentence is the Status row, one function (UI-9)', () => {
  test.each([
    ['open', directionView(base), 'help.moveOut.open'],
    ['paused (switched off by the file)', directionView({ ...base, allowed: false, status: verified({ off: ['moveIn'], mode: 'maintenance' }) }), 'help.moveOut.paused'],
    ['paused (unverified)', directionView({ ...base, allowed: false, status: { kind: 'unverified', reason: 'unreachable' } }), 'help.moveOut.paused'],
    ['unavailable: upgrade', directionView({ ...base, capable: false }), 'help.moveOut.upgrade'],
    ['unavailable: off in this build', directionView({ ...base, flag: false }), 'help.moveOut.off'],
    ['unavailable: no setup on this network', directionView({ ...base, configured: false }), 'help.moveOut.none'],
    ['unknown: no connection yet', directionView({ ...base, capable: null }), 'help.moveOut.connecting'],
  ])('%s', (_name, view, key) => {
    expect(helpMoveOutKey(view)).toBe(key); expect(hasCopy(key)).toBe(true);
  });
});

// CEO decision 2026-11-26 (DECISIONS 262): no expiry, so the Status page says when the file was signed.
test('fileView says when the file was signed, and no expiry', () => {
  expect(fileView(verified())).toMatchObject({ kind: 'verified', signed: formatUtc(1_700_000_000) });
  expect(fileView(verified())).not.toHaveProperty('expires');
});
