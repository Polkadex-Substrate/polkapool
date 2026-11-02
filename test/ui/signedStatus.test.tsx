// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { AppServicesProvider, useAppServices, type AppServicesValue } from '../../src/ui/AppServices.tsx';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
test('production status fetch enables configured operations, then a signed halt closes them without replacing live controllers', async () => {
  vi.stubEnv('DEV', false);
  const key = (n: number): `0x${string}` => `0x${String(n).repeat(64)}`;
  const keys = [key(1), key(2), key(3)] as const;
  const net = { ...TESTNET, status: { ...TESTNET.status, publicKeys: keys } };
  let seq = 1, mode = 'normal'; const now = 1_800_000_000;
  const loadStatus = vi.fn(async () => ({ body: JSON.stringify({ v: 1, network: net.id, seq, mode,
    issuedAt: now - 1, expiresAt: now + 600, off: [], messageKey: null }), sigs: keys.slice(0, 2).map((key) => ({ key, sig: `0x${'ab'.repeat(64)}` })) }));
  const f = fakeSession(), timers = manualTimers();
  const factories = { connect: async () => f.session, loadHash: async () => (b: Uint8Array) => blake2AsU8a(b, 512),
    win: null, storage: memoryStorage(), ...timers, now: () => now * 1000, random: () => 0.5, randomId: () => 'unused',
    loadStatus, statusVerifier: async () => () => true };
  let services!: AppServicesValue;
  function Probe() { services = useAppServices()!; return <StatusPage net={net} build={{ version: 'test', commit: 'abc1234', network: net.id }} />; }
  render(<AppServicesProvider net={net} configOk approvalsAllowed appCommit="abc1234" factories={factories}><Probe /></AppServicesProvider>);
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy();
  await act(async () => { await flush(); });
  expect(loadStatus).toHaveBeenCalledTimes(1);
  expect(screen.getByText(t('status.newOps.on'))).toBeTruthy(); expect(services.statusAllows()).toBe(true);
  const swap = services.swap!; act(() => swap.setText('1'));
  mode = 'halt'; seq = 2;
  await act(async () => { timers.runAll(); await flush(); });
  expect(screen.getByText(t('status.newOps.off'))).toBeTruthy(); expect(services.statusAllows()).toBe(false);
  expect(services.swap).toBe(swap); expect(swap.getSnapshot().form.text).toBe('1');
});
