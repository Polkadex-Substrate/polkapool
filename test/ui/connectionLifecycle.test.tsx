// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AppServicesProvider, useAppServices } from '../../src/ui/AppServices.tsx';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { App } from '../../src/App.tsx';
import { t } from '../../src/copy/en.ts';
import userEvent from '@testing-library/user-event';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { COPY } from '../../src/copy/en.ts';

afterEach(cleanup);

function Connection() { return <p>{useAppServices()?.conn}</p>; }
test('a failed connection cleanup after a successful session is contained', async () => {
  const f = fakeSession(), timers = manualTimers(), close = vi.spyOn(f.session, 'close').mockRejectedValue(new Error('already closed'));
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: () => new Promise(() => {}), win: null, storage: null, ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  const view = render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="abc" factories={factories}><Connection /></AppServicesProvider>);
  await act(async () => { await flush(); }); view.unmount(); await flush(); expect(close).toHaveBeenCalledOnce();
});

test('a queued retry and late hash initialization after cleanup cannot restart services', async () => {
  const callbacks: Array<() => void> = [], connect = vi.fn().mockRejectedValue(new Error('offline'));
  let resolve!: (hash: (b: Uint8Array) => Uint8Array) => void;
  const factories: AppServiceFactories = { connect, loadHash: () => new Promise((r) => { resolve = r; }), win: null, storage: null,
    setTimeout: (cb) => callbacks.push(cb), clearTimeout: () => {}, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  const view = render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="abc" factories={factories}><Connection /></AppServicesProvider>);
  await act(async () => { await flush(); }); view.unmount();
  await act(async () => { callbacks.forEach((cb) => cb()); resolve((b) => blake2AsU8a(b, 512)); await flush(); });
  expect(connect).toHaveBeenCalledOnce();
});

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

test('full app uses hash routes and the skip link focuses its content', async () => {
  const f = fakeSession(), timers = manualTimers(), user = userEvent.setup();
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => (b) => blake2AsU8a(b, 512), win: null, storage: memoryStorage(), ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  render(<App net={TESTNET} build={{ version: 'test', commit: 'abc', network: TESTNET.id }} framed={false} pathGateway={false} configOk factories={factories} />);
  await act(async () => { await flush(); }); await user.click(screen.getByRole('link', { name: t('shell.skipToContent') })); expect(document.activeElement?.id).toBe('main-content');
});
test('configuration failure avoids network connection; late resolves and rejects after unmount are disposed', async () => {
  const timers = manualTimers(), f = fakeSession(), close = vi.spyOn(f.session, 'close').mockRejectedValue(new Error('already closed'));
  let resolve!: (s: typeof f.session) => void, reject!: (e: unknown) => void;
  const factories: AppServiceFactories = { connect: vi.fn(() => new Promise<typeof f.session>((yes, no) => { resolve = yes; reject = no; })), loadHash: () => new Promise(() => {}), win: null, storage: null, ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  const renderProvider = (configOk: boolean) => render(<AppServicesProvider net={TESTNET} configOk={configOk} approvalsAllowed appCommit="abc" factories={factories}><Connection /></AppServicesProvider>);
  const blocked = renderProvider(false); expect(factories.connect).not.toHaveBeenCalled(); blocked.unmount();
  const late = renderProvider(true); late.unmount(); resolve(f.session); await act(async () => { await flush(); }); expect(close).toHaveBeenCalledOnce();
  const failed = renderProvider(true); failed.unmount(); reject(new Error('offline')); await act(async () => { await flush(); }); expect(timers.size()).toBe(0);
});
test('wallet selection works in memory when browser storage is unavailable', async () => {
  const timers = manualTimers(), f = fakeSession(), hash = (b: Uint8Array) => blake2AsU8a(b, 512);
  const { encodeSs58 } = await import('../../src/core/encoding/ss58.ts'); const account = encodeSs58(new Uint8Array(32).fill(7), hash);
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => hash, win: { injectedWeb3: { test: { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: account }] } }) } } }, storage: null, ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  let svc: AppServicesValue | null = null; function Capture() { svc = useAppServices(); return null; }
  render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed appCommit="abc" factories={factories}><Capture /></AppServicesProvider>);
  await act(async () => { await flush(); }); await act(async () => { await svc!.wallet!.connect('test'); }); expect(svc!.wallet!.getSnapshot().selected?.address).toBe(account);
  await act(async () => { svc!.wallet!.disconnect(); }); expect(svc!.wallet!.getSnapshot().selected).toBeNull();
});
test('status uses the real signature adapter when no verifier is injected, and wrong networks are explicit', async () => {
  const timers = manualTimers(); const net = { ...TESTNET, rpc: { ...TESTNET.rpc, crossCheck: ['wss://second.example'] }, status: { ...TESTNET.status, publicKeys: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`, `0x${'33'.repeat(32)}`] as [`0x${string}`, `0x${string}`, `0x${string}`] } };
  const loadStatus = vi.fn(async () => ({})); const factories: AppServiceFactories = { connect: vi.fn().mockRejectedValue({ attempts: [{ result: 'wrong-network' }] }), loadHash: async () => { throw new Error('unavailable'); }, loadStatus, win: null, storage: null, ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  render(<AppServicesProvider net={net} configOk approvalsAllowed appCommit="abc" factories={factories}><StatusPage net={net} build={{ version: 'test', commit: 'abc', network: net.id }} /></AppServicesProvider>);
  await act(async () => { await flush(); }); expect(screen.getByText(t('conn.wrongNetwork'))).toBeTruthy(); expect(screen.getByText(t('status.checks.cross'))).toBeTruthy();
  await waitFor(() => expect(loadStatus).toHaveBeenCalled());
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
