// What the Status page says (FR-C2, FR-B9), decided without React.
import { describe, expect, test } from 'vitest';
import { FEATURES, type StatusBody, type StatusState } from '../../src/core/status/statusFile.ts';
import { directionView, fileView, formatUtc, helpMoveOutKey, poolStatusView, type DirectionInput } from '../../src/core/status/view.ts';
import { hasCopy } from '../../src/copy/en.ts';

const body = (over: Partial<StatusBody> = {}): StatusBody => ({ v: 1, network: 'polkadex-testnet', seq: 7, issuedAt: 1_700_000_000, expiresAt: 1_700_086_400, mode: 'normal', off: [], messageKey: null, ...over });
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

describe('fileView: mode, sequence, expiry, what is switched off', () => {
  test('verified', () => {
    expect(fileView(verified({ mode: 'maintenance', off: ['swap', 'moveOut'], messageKey: 'status.message.maintenance' }))).toEqual({
      kind: 'verified', mode: 'maintenance', seq: 7, expires: formatUtc(1_700_086_400), off: ['swap', 'moveOut'], messageKey: 'status.message.maintenance',
    });
  });
  test('unverified carries a copy key for every reason', () => {
    for (const reason of ['schema', 'sig', 'expired', 'future', 'rollback', 'network', 'noKeys', 'unreachable', 'notYetRead', 'updateRequired'] as const) {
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
