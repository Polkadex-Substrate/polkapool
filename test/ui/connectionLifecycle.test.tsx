// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AppServicesProvider, useAppServices } from '../../src/ui/AppServices.tsx';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';

afterEach(cleanup);

function Connection() { return <p>{useAppServices()?.conn}</p>; }

test('an initial connection failure retries, but unmount cancels the next dial', async () => {
  const timers = manualTimers();
  const connect = vi.fn().mockRejectedValue({ attempts: [] });
  const factories: AppServiceFactories = {
    connect, loadHash: () => new Promise(() => {}), win: null, storage: memoryStorage(),
    ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused',
  };
  const view = render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="test" factories={factories}><Connection /></AppServicesProvider>);
  await act(async () => { await flush(); });
  expect(screen.getByText('offline')).toBeTruthy(); // empty attempts is not a wrong network
  expect(timers.size()).toBe(1);
  await act(async () => { timers.runAll(); await flush(); });
  expect(connect).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(timers.size()).toBe(0);
  timers.runAll();
  expect(connect).toHaveBeenCalledTimes(2);
});

test('Status exposes the startup exception instead of hiding it behind retrying', async () => {
  const timers = manualTimers();
  const factories: AppServiceFactories = {
    connect: vi.fn().mockRejectedValue(new Error('runtime metadata did not finish loading')),
    loadHash: () => new Promise(() => {}), win: null, storage: memoryStorage(),
    ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused',
  };
  render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="test" factories={factories}>
    <StatusPage net={TESTNET} build={{ version: 'test', commit: 'test', network: TESTNET.id }} />
  </AppServicesProvider>);
  await act(async () => { await flush(); });
  expect(screen.getByText('Last connection error')).toBeTruthy();
  expect(screen.getByText('runtime metadata did not finish loading')).toBeTruthy();
  expect(screen.getByText(TESTNET.rpc.endpoints[0]!)).toBeTruthy();
});
