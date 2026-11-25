// The status gate and its single development-only exception. Under vitest
// import.meta.env.DEV is true; vi.stubEnv flips it to false the way
// `vite build` does, so both modes are exercised. The compiled-out property
// of a real production build is proved by scripts/guards/no-dev-bypass.sh.

import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { DEV_BYPASS_MARKER, STATUS_GATE_ID, devBypassAllowed, statusGate } from '../../src/chain/statusGate.ts';
import { FEATURES, type StatusBody, type StatusState } from '../../src/core/status/statusFile.ts';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { COPY } from '../../src/copy/en.ts';

const NOW = 1_800_000_000;
const body = (o: Partial<StatusBody> = {}): StatusBody => ({
  v: 1, network: 'polkadex-testnet', seq: 5, issuedAt: NOW - 100, expiresAt: NOW + 3600, mode: 'normal', off: [], messageKey: null, ...o,
});
const noKeys: StatusState = { kind: 'unverified', reason: 'noKeys' };
const others: StatusState[] = [
  { kind: 'unverified', reason: 'sig' }, { kind: 'unverified', reason: 'expired' }, { kind: 'unverified', reason: 'rollback' },
  { kind: 'unverified', reason: 'network' }, { kind: 'unverified', reason: 'schema' },
  { kind: 'unverified', reason: 'unreachable' }, { kind: 'unverified', reason: 'notYetRead' },
];
const build = { version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' };

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('devBypassAllowed (the pure condition)', () => {
  test('only testnet + unverified + noKeys', () => {
    expect(devBypassAllowed(TESTNET, noKeys)).toBe(true);
    expect(devBypassAllowed(MAINNET, noKeys)).toBe(false);
    for (const st of others) expect(devBypassAllowed(TESTNET, st)).toBe(false);
    expect(devBypassAllowed(TESTNET, { kind: 'verified', body: body({ mode: 'halt' }) })).toBe(false);
  });
});

describe('statusGate in a development build', () => {
  test('testnet with no status keys may start, and says so once', () => {
    vi.stubEnv('DEV', true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(statusGate('swap', noKeys, NOW, TESTNET)).toBe(true);
    expect(statusGate('poolAdd', noKeys, NOW, TESTNET)).toBe(true);
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
    if (warn.mock.calls.length) expect(String(warn.mock.calls[0]![0])).toContain(DEV_BYPASS_MARKER);
  });
  test('every other unverified reason and mainnet stay closed, even in development', () => {
    vi.stubEnv('DEV', true);
    for (const f of FEATURES) {
      for (const st of others) expect(statusGate(f, st, NOW, TESTNET)).toBe(false);
      expect(statusGate(f, noKeys, NOW, MAINNET)).toBe(false);
      expect(statusGate(f, { kind: 'verified', body: body({ mode: 'halt' }) }, NOW, TESTNET)).toBe(false);
      expect(statusGate(f, { kind: 'verified', body: body() }, NOW + 7200, TESTNET)).toBe(false);
    }
  });
  test('a verified normal status still allows, and a feature switched off stays off', () => {
    vi.stubEnv('DEV', true);
    expect(statusGate('swap', { kind: 'verified', body: body() }, NOW, TESTNET)).toBe(true);
    expect(statusGate('swap', { kind: 'verified', body: body({ off: ['swap'] }) }, NOW, TESTNET)).toBe(false);
  });
});

describe('statusGate in a production build (DEV false)', () => {
  test('no bypass: testnet with no status keys stays closed', () => {
    vi.stubEnv('DEV', false);
    for (const f of FEATURES) expect(statusGate(f, noKeys, NOW, TESTNET)).toBe(false);
  });
  test('no bypass warning is ever logged', () => {
    vi.stubEnv('DEV', false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    statusGate('swap', noKeys, NOW, TESTNET);
    expect(warn).not.toHaveBeenCalled();
  });
  test('a verified status still allows', () => {
    vi.stubEnv('DEV', false);
    expect(statusGate('swap', { kind: 'verified', body: body() }, NOW, TESTNET)).toBe(true);
  });
});

describe('Status page shows the gate', () => {
  test('configured keys stay closed in both builds; only unkeyed development can bypass', () => {
    vi.stubEnv('DEV', false);
    const prod = renderToString(<StatusPage net={TESTNET} build={build} />);
    expect(prod).toContain(COPY['status.newOps.off']);
    expect(prod).toContain(`data-status-gate="${STATUS_GATE_ID}"`);
    vi.stubEnv('DEV', true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(renderToString(<StatusPage net={TESTNET} build={build} />)).toContain(COPY['status.newOps.off']);
    const unkeyed = { ...TESTNET, status: { ...TESTNET.status, publicKeys: null } };
    expect(renderToString(<StatusPage net={unkeyed} build={build} />)).toContain(COPY['status.newOps.on']);
    expect(renderToString(<StatusPage net={MAINNET} build={build} />)).toContain(COPY['status.newOps.off']);
  });
});
