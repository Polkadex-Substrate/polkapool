// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, fireEvent } from '@testing-library/react';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, TX_HASH } from '../helpers/fakeSession.ts';
import { pageReload } from '../../src/ui/reload.tsx';
import type { Capabilities } from '../../src/chain/capabilities.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('a delayed update offers reload, retains pending activity, and recovers without submitting again', async () => {
  const caps: Partial<Capabilities> = { signing: { ok: true } };
  const m = mountApp({ capabilities: caps }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  const swap = m.services().swap!;
  await act(async () => { swap.setText('10'); m.timers.runAll(); await flush(); swap.openReview(); await swap.confirm(); });
  expect(m.f.sent).toHaveLength(1);
  const saved = m.services().activity.getSnapshot();
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  await act(async () => { caps.signing = { ok: false, reason: 'runtime.updateDelayed' }; m.f.upgrade(); await flush(); });
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' }).textContent).toContain('The network update check is taking longer. You still cannot approve on Polkadex. Reload the page to check again.');
  fireEvent.click(screen.getByRole('button', { name: 'Reload page' }));
  expect(reload).toHaveBeenCalledOnce();
  expect(m.services().activity.getSnapshot()).toEqual(saved);
  expect(m.services().swap).toBe(swap); expect(swap.getSnapshot().form.text).toBe('10');
  await act(async () => { m.f.sent[0]!.h.emit({ type: 'finalized', blockHash: `0x${'aa'.repeat(32)}`, outcome: { ok: true } }); });
  expect(swap.getSnapshot().tx?.state.name).toBe('finalized');
  await act(async () => { caps.signing = { ok: true }; m.f.upgrade(); await flush(); });
  expect(screen.queryByRole('alert', { name: 'Polkadex approvals' })).toBeNull();
  expect(m.f.sent).toHaveLength(1);
});

test('Status explains approval support through checking, delay, unsupported, ready and disconnected states', async () => {
  const caps: Partial<Capabilities> = { signing: { ok: true } };
  const m = mountApp({ capabilities: caps }); await settle(m);
  await act(async () => { await m.router.navigate('/status'); });
  const row = await screen.findByRole('status', { name: 'Approvals' });
  expect(row.textContent).toContain('This app supports the network version.');
  for (const [reason, text] of [
    ['runtime.checking', 'The app is checking a network update. You cannot approve on Polkadex while it checks.'],
    ['runtime.updateDelayed', 'The network update check is taking longer. You still cannot approve on Polkadex. Reload the page to check again.'],
    ['runtime.approvalsUnavailable', 'needs an update'],
  ]) {
    await act(async () => { caps.signing = { ok: false, reason: reason! }; m.f.upgrade(); await flush(); });
    expect(row.textContent).toContain(text);
  }
  await act(async () => { caps.signing = { ok: true }; m.f.upgrade(); await flush(); });
  expect(row.textContent).toContain('This app supports the network version.');
  for (const state of ['reconnecting', 'offline', 'wrong-network'] as const) {
    await act(async () => { m.f.setState(state); });
    expect(row.textContent).toContain('Connect to check approval support');
    expect(row.textContent).not.toContain('This app supports the network version.');
  }
  expect(m.f.sent).toHaveLength(0);
});

test('Status does not claim support before the first connection', async () => {
  const m = mountApp({ connect: () => new Promise(() => {}) }); await settle(m);
  await act(async () => { await m.router.navigate('/status'); });
  const row = await screen.findByRole('status', { name: 'Approvals' });
  expect(row.textContent).toContain('Connect to check approval support');
  expect(screen.queryByRole('button', { name: 'Reload page' })).toBeNull();
});


test('an uncertain swap survives wallet disconnect and remount while runtime recovery is offered', async () => {
  const caps: Partial<Capabilities> = { signing: { ok: true } };
  const m = mountApp({ capabilities: caps }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  const swap = m.services().swap!;
  await act(async () => { swap.setText('10'); m.timers.runAll(); await flush(); swap.openReview(); await swap.confirm(); });
  await act(async () => {
    m.f.sent[0]!.h.onTxHash!(TX_HASH); m.f.sent[0]!.h.emit({ type: 'sendUnknown' });
    caps.signing = { ok: false, reason: 'runtime.updateDelayed' }; m.f.upgrade();
    m.services().wallet!.disconnect(); await flush();
  });
  expect(m.services().swap!.getSnapshot().account).toBeNull();
  expect(m.services().activity.getSnapshot()[0]).toMatchObject({ state: 'unconfirmed', legs: [expect.objectContaining({ txHash: TX_HASH, note: 'sendUnknown' })] });
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Reload page' })); expect(reload).toHaveBeenCalledOnce();
  cleanup();
  const next = mountApp({ storage: m.storage, capabilities: caps }); await settle(next);
  await act(async () => { await next.router.navigate('/activity'); });
  expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
  expect(next.services().activity.getSnapshot()[0]).toMatchObject({ state: 'unconfirmed', legs: [expect.objectContaining({ txHash: TX_HASH, note: 'sendUnknown' })] });
  expect(next.f.sent).toHaveLength(0); expect(next.chain.send).not.toHaveBeenCalled();
});
