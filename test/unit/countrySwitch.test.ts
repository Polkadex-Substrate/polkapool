// The country switch of the signed status file (#509). It ships unused: no list, no country, no change.
import { describe, expect, test } from 'vitest';
import * as status from '../../src/core/status/statusFile.ts';
import { FEATURES, mayStart, parseStatusBody, type StatusBody, type StatusState } from '../../src/core/status/statusFile.ts';
import { directionView, fileView } from '../../src/core/status/view.ts';
import { bodyFromIntent, describeBody, parseIntent, reopenedCountries } from '../../scripts/release/lib/status.ts';
import worker from '../../worker/index.ts';
import { statusView } from '../../scripts/spikes/bridge-live-roundtrip.mjs';

const raw = (p: Record<string, unknown> = {}) => JSON.stringify({ v: 1, network: 'polkadex', seq: 7, issuedAt: 1_800_000_000, mode: 'normal', off: [], messageKey: null, ...p });
const state = (list: string[] | undefined, country?: string | null, p: Record<string, unknown> = {}): StatusState =>
  ({ kind: 'verified', body: { ...JSON.parse(raw(p)), ...(list ? { blockedCountries: list } : {}) } as StatusBody, ...(country === undefined ? {} : { country }) } as StatusState);
const stop = (st: StatusState) => (status as unknown as { countryStop(s: StatusState): string | null }).countryStop(st);

describe('the signed body', () => {
  test('a list of two-letter codes is read, and a body without one reads as before', () => {
    expect(parseStatusBody(raw({ blockedCountries: ['IN', 'US'] }))).toMatchObject({ seq: 7, blockedCountries: ['IN', 'US'] });
    expect(parseStatusBody(raw())).not.toHaveProperty('blockedCountries');
  });
  test.each([
    ['empty', []], ['not a list', 'IN'], ['null', null], ['lower case', ['in']], ['three letters', ['IND']], ['a number', [91]],
    ['twice the same', ['IN', 'IN']], ['out of order', ['US', 'IN']], ['the code for unknown', ['XX']],
  ])('a list that is %s refuses the whole file', (_name, blockedCountries) => {
    expect(parseStatusBody(raw({ blockedCountries }))).toBeNull();
  });
});

describe('who may start something new', () => {
  test('without a list nobody is stopped, whatever is known of the visitor', () => {
    for (const country of [undefined, null, 'IN']) {
      expect(stop(state(undefined, country))).toBeNull();
      for (const f of FEATURES) expect(mayStart(f, state(undefined, country)), f).toBe(true);
    }
  });
  test('with a list: a listed country is stopped for every new operation, another is not', () => {
    expect(stop(state(['IN'], 'IN'))).toBe('listed'); expect(stop(state(['IN'], 'DE'))).toBeNull();
    for (const f of FEATURES) { expect(mayStart(f, state(['IN'], 'IN')), f).toBe(false); expect(mayStart(f, state(['IN'], 'DE')), f).toBe(true); }
  });
  test('with a list, an unknown country is stopped too: the switch fails closed', () => {
    for (const country of [undefined, null]) { expect(stop(state(['IN'], country))).toBe('unknown'); expect(mayStart('swap', state(['IN'], country))).toBe(false); }
  });
  test('it never opens what another switch closed, and an unverified file says nothing about countries', () => {
    expect(mayStart('swap', state(['IN'], 'DE', { mode: 'halt' }))).toBe(false);
    expect(mayStart('moveIn', state(['IN'], 'DE', { mode: 'maintenance', off: ['moveIn'] }))).toBe(false);
    expect(stop({ kind: 'unverified', reason: 'unreachable' })).toBeNull();
  });
});

describe('what the Status page says', () => {
  const base = { configured: true, flag: true, capable: true, allowed: false, feature: 'moveIn' as const };
  test('a direction names the country as the reason, before a halt that also applies', () => {
    expect(directionView({ ...base, status: state(['IN'], 'IN', { mode: 'halt' }) })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.country' });
    expect(directionView({ ...base, status: state(['IN'], null) })).toEqual({ kind: 'paused', whyKey: 'status.dir.why.countryUnknown' });
    expect(directionView({ ...base, status: state(['IN'], 'DE', { mode: 'halt' }) }).whyKey).toBe('status.dir.why.halt');
  });
  test('the file row carries the list', () => {
    expect(fileView(state(['IN', 'US'], 'DE'))).toMatchObject({ blockedCountries: ['IN', 'US'] });
    expect(fileView(state(undefined))).not.toHaveProperty('blockedCountries');
  });
});

describe('the release tools', () => {
  const intent = (p: Record<string, unknown> = {}) => JSON.stringify({ network: 'polkadex', sequence: 7, issuedAt: 1_800_000_000, swapsOpen: true, poolOpen: true, moveOpen: true, message: null, ...p });
  const body = (p: Record<string, unknown>) => { const r = parseIntent(intent(p)); if (!r.ok) throw new Error(r.error); return bodyFromIntent(r.value); };
  test('an intent without countries, or with none, signs the same bytes as before', () => {
    expect(body({})).toBe(raw()); expect(body({ blockedCountries: [] })).toBe(raw());
  });
  test('countries are sorted into one form, the app accepts it, and the signer reads their names first', () => {
    const text = body({ blockedCountries: ['US', 'IN'] });
    expect(text).toBe(raw({ blockedCountries: ['IN', 'US'] })); expect(parseStatusBody(text)).not.toBeNull();
    expect(describeBody(text).join('\n')).toContain('NOT OFFERED IN: India (IN), United States (US)');
    expect(describeBody(body({})).join('\n')).toContain('countries:  offered everywhere');
  });
  test.each([['a name', ['India']], ['lower case', ['in']], ['twice', ['IN', 'IN']], ['a code that is no country', ['ZZ']], ['UK, which the host calls GB', ['UK']], ['the EU, which is no country to the host', ['EU']], ['unknown', ['XX']], ['not a list', 'IN']])('an intent with %s is refused with a reason', (_n, blockedCountries) => {
    const r = parseIntent(intent({ blockedCountries }));
    expect(r.ok ? '' : r.error).toContain('blockedCountries');
  });
  test('a signed code without a name is still shown to the signer', () => {
    expect(describeBody(raw({ blockedCountries: ['AA', 'IN'] })).join('\n')).toContain('NOT OFFERED IN: no such country (AA), India (IN)');
    expect(parseIntent(intent({ blockedCountries: ['AA'] })).ok).toBe(false);
  });
  test('the warning names only the countries that open again', () => {
    const b = (list?: string[]) => parseStatusBody(raw(list ? { blockedCountries: list } : {}))!;
    expect(reopenedCountries(b(['IN', 'US']), b(['US']))).toBe('WARNING: this file offers the app again in: India (IN)');
    expect(reopenedCountries(b(['IN']), b())).toContain('India (IN)');
    for (const [live, next] of [[null, b()], [b(), b(['IN'])], [b(['IN']), b(['IN', 'US'])], [b(), b()]] as const) expect(reopenedCountries(live, next)).toBeNull();
  });
  test('the live check judges the switches, not the place it runs in, and names the countries', () => {
    const v = statusView(state(['IN']) as never, ['in', 'out']);
    expect(v.refusals).toEqual([]); expect(v.line).toContain('not offered in: IN');
    expect(statusView(state(['IN'], undefined, { mode: 'halt' }) as never, ['in']).refusals).toHaveLength(1);
    expect(statusView(state(undefined) as never, ['in']).line).not.toContain('not offered');
  });
});

describe('the Worker names the visitor country beside the file', () => {
  const ask = (cf: unknown, method = 'GET') => worker.fetch(Object.assign(new Request('https://swap.polkadex.ee/status.json', { method }), cf === undefined ? {} : { cf }), { STATUS: { get: async () => '{}' } });
  test('a known country goes out in one header that other origins may read, on GET and HEAD', async () => {
    for (const method of ['GET', 'HEAD']) {
      const r = await ask({ country: 'IN' }, method);
      expect(r.headers.get('x-visitor-country')).toBe('IN'); expect(r.headers.get('access-control-expose-headers')).toBe('X-Visitor-Country');
      expect(r.headers.get('cache-control')).toContain('no-store');
    }
  });
  test.each([['no details', undefined], ['no country', {}], ['unknown', { country: 'XX' }], ['Tor', { country: 'T1' }], ['nonsense', { country: 'IN\r\nX: 1' }], ['not text', { country: 7 }]])('%s: no header', async (_n, cf) => {
    const r = await ask(cf); expect(r.status).toBe(200); expect(r.headers.get('x-visitor-country')).toBeNull();
  });
  test('a missing file never carries a country', async () => {
    const r = await worker.fetch(Object.assign(new Request('https://swap.polkadex.ee/status.json'), { cf: { country: 'IN' } }), { STATUS: { get: async () => null } });
    expect(r.status).toBe(404); expect(r.headers.get('x-visitor-country')).toBeNull();
  });
});
