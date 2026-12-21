// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, screen, fireEvent } from '@testing-library/react';
import { guided } from '../helpers/guided.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';
import { pageReload } from '../../src/ui/reload.tsx';
import type { Capabilities } from '../../src/chain/capabilities.ts';

const blocked = { ok: false, reason: 'runtime.approvalsUnavailable' } as const;
const notice = 'This app needs an update before you can approve on Polkadex.';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('unsupported approvals are explained before connecting a wallet, with reload and working navigation', async () => {
  const caps = { signing: blocked } as Partial<Capabilities>;
  const m = mountApp({ capabilities: caps }); await settle(m);
  const reload = vi.spyOn(pageReload, 'run').mockImplementation(() => {});
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' }).textContent).toContain(notice);
  expect(screen.getByRole('link', { name: /Test network.*Connected/ })).toBeTruthy();
  expect(m.services().wallet?.getSnapshot().selected).toBeNull();
  expect(m.services().swap!.getSnapshot().preflight.issues[0]?.copyKey).toBe('runtime.approvalsUnavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Reload page' }));
  expect(reload).toHaveBeenCalledOnce();
  await act(async () => { await m.router.navigate('/activity'); });
  expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' }).textContent).toContain(notice);
  expect(m.f.sent).toHaveLength(0);
});

test('runtime changes refresh the notice without losing the form, wallet or pending swap', async () => {
  const caps = { signing: { ok: true } } as Partial<Capabilities>;
  const m = mountApp({ capabilities: caps }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
  const swap = m.services().swap!;
  await act(async () => { swap.setText('10'); m.timers.runAll(); await flush(); swap.openReview(); await swap.confirm(); });
  expect(m.f.sent).toHaveLength(1);
  await act(async () => { caps.signing = blocked; m.f.upgrade(394); await flush(); });
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' })).toBeTruthy();
  expect(swap.getSnapshot().form.text).toBe('10');
  expect(m.services().swap).toBe(swap);
  expect(m.services().wallet!.getSnapshot().selected).not.toBeNull();
  await act(async () => { m.f.sent[0]!.h.emit({ type: 'finalized', blockHash: `0x${'aa'.repeat(32)}`, outcome: { ok: true } }); });
  expect(swap.getSnapshot().tx?.state.name).toBe('finalized');
  await act(async () => { caps.signing = { ok: true }; m.f.upgrade(395); await flush(); });
  expect(screen.queryByRole('alert', { name: 'Polkadex approvals' })).toBeNull();
  expect(m.f.sent).toHaveLength(1);
});

test('reconnecting refreshes readiness and connecting does not claim that the app needs updating', async () => {
  const caps = { signing: blocked } as Partial<Capabilities>;
  const m = mountApp({ capabilities: caps }); await settle(m);
  await act(async () => { m.f.setState('reconnecting'); });
  expect(screen.queryByRole('alert', { name: 'Polkadex approvals' })).toBeNull();
  await act(async () => { caps.signing = { ok: true }; m.f.setState('connected'); });
  expect(screen.queryByRole('alert', { name: 'Polkadex approvals' })).toBeNull();
  await act(async () => { caps.signing = blocked; m.f.setState('reconnecting'); m.f.setState('connected'); });
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' })).toBeTruthy();
});


test('pending metadata has its own notice and cross-network swaps stay closed until signing is ready', async () => {
  const caps = { signing: { ok: false, reason: 'runtime.checking' } } as Partial<Capabilities>;
  const m = mountApp({ capabilities: caps }); await settle(m);
  expect(screen.getByRole('alert', { name: 'Polkadex approvals' }).textContent).toContain('The app is checking a network update. You cannot approve on Polkadex while it checks.');
  expect(screen.queryByRole('button', { name: 'Reload page' })).toBeNull();
  expect(m.services().swap!.getSnapshot().preflight.issues[0]?.copyKey).toBe('runtime.checking');
  for (const input of [guided('buy'), guided('sell'), guided('buy', 'To'), guided('sell', 'To')]) expect(input.disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Other Networks' }) as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { caps.signing = { ok: true }; m.f.upgrade(395); await flush(); });
  for (const input of [guided('buy'), guided('sell'), guided('buy', 'To'), guided('sell', 'To')]) expect(input.disabled).toBe(false);
});
