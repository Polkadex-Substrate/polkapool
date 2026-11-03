// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AppServicesProvider, useAppServices } from '../../src/ui/AppServices.tsx';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { COPY } from '../../src/copy/en.ts';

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
  // Plain words on the line; the library text only behind Details.
  expect(screen.getByText(COPY['status.error.timeout'])).toBeTruthy();
  const detail = screen.getByText('runtime metadata did not finish loading');
  expect(detail.closest('details')?.querySelector('summary')?.textContent).toBe(COPY['status.error.details']);
  expect(detail.closest('dd')?.querySelector('.status-error')?.textContent).toBe(COPY['status.error.timeout']);
  expect(screen.getByText(TESTNET.rpc.endpoints[0]!)).toBeTruthy();
});

test('Status words each kind of connection failure plainly, with the raw text as detail', async () => {
  const { ConnectError } = await import('../../src/chain/client.ts');
  const cases: Array<[unknown, keyof typeof COPY, string]> = [
    [new ConnectError([{ url: 'wss://a.example', result: 'wrong-network', detail: '0x12' }]), 'status.error.wrongNetwork', 'wss://a.example=wrong-network'],
    [new ConnectError([{ url: 'wss://a.example', result: 'error', detail: 'websocket error' }]), 'status.error.unreachable', 'websocket error'],
    [{ attempts: [] }, 'status.error.unreachable', COPY['conn.failureUnknown']],
  ];
  for (const [error, key, detail] of cases) {
    const timers = manualTimers();
    const factories: AppServiceFactories = {
      connect: vi.fn().mockRejectedValue(error), loadHash: () => new Promise(() => {}), win: null, storage: memoryStorage(),
      ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused',
    };
    const view = render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="test" factories={factories}>
      <StatusPage net={TESTNET} build={{ version: 'test', commit: 'test', network: TESTNET.id }} />
    </AppServicesProvider>);
    await act(async () => { await flush(); });
    expect(screen.getByText(COPY[key])).toBeTruthy();
    expect(view.container.querySelector('details pre')?.textContent).toContain(detail);
    view.unmount();
  }
});
