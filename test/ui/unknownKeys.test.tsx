// @vitest-environment happy-dom
// UI-8: each call site passes the fallback the design lists, so an unknown key says only what is true there
// and never claims a fee. Move errors and the Move check are covered in moveErrorSlot and liveRegions tests.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { RecoveryReferenceForm } from '../../src/features/bridge/RecoveryReferenceForm.tsx';
import { WalletConnectOptions } from '../../src/ui/WalletMenu.tsx';
import { TxProgress } from '../../src/ui/TxProgress.tsx';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import * as services from '../../src/ui/AppServices.tsx';
import type { MoveController, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import type { WalletController, WalletSnapshot } from '../../src/wallets/walletController.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { t, type CopyKey } from '../../src/copy/en.ts';
import { flush } from '../helpers/fakeSession.ts';
import { hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const nothingAboutFees = () => expect(document.body.textContent).not.toMatch(/network fee|fee was/i);

test('the Move state line with an unknown state says to keep the reference and not send again', () => {
  const snapshot = { record: savedMove({ state: 'zzz' as never }), unchecked: [] } as unknown as MoveSnapshot;
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
  render(<MemoryRouter><MoveProgress svc={{ net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue} c={c} /></MemoryRouter>);
  expect(document.querySelector('p.move-state')!.textContent).toBe(t('move.state.noMessage')); nothingAboutFees();
});

test('the Move check line with an unknown result says the move could not be checked', async () => {
  const snapshot = { record: savedMove({ state: 'source' }), unchecked: [] } as unknown as MoveSnapshot;
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn(async () => 'zzz') } as unknown as MoveController;
  render(<MemoryRouter><MoveProgress svc={{ net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue} c={c} /></MemoryRouter>);
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.recheck') }));
  expect(screen.getByRole('status', { name: t('move.checkStatus') }).textContent).toBe(t('move.check.unavailable'));
});

test('the recovery form with an unknown problem says the reference could not be checked and nothing was saved', async () => {
  render(<RecoveryReferenceForm onRecover={async () => 'zzz.unknown'} />);
  const user = userEvent.setup(); await user.type(screen.getByRole('textbox'), `0x${'ab'.repeat(32)}`); await user.keyboard('{Enter}');
  expect((await screen.findByText(t('move.referenceUnchecked'))).className).toBe('issue issue-block');
});

test('an unknown wallet error says the connection did not work, with no claim about what was shared', () => {
  const snap = { extensions: ['k'], enabled: ['k'], status: 'error', pending: null, error: 'zzz', errorSource: null, accounts: [], selected: null, missing: false, env: { mobile: false, nova: false }, otherNetwork: {}, hiddenNetworks: {} } as unknown as WalletSnapshot;
  render(<WalletConnectOptions wallet={{ refresh() {}, disconnect() {} } as unknown as WalletController} snapshot={snap} />);
  expect(screen.getByText(t('wallet.error.other'))).toBeTruthy(); nothingAboutFees();
});

test('the approvals strip with an unknown reason falls back to the update line, which Reload answers', async () => {
  const m = mountApp({ capabilities: { signing: { ok: false, reason: 'zzz.unknown' } } }); await settle(m);
  const strip = document.querySelector(`[aria-label="${t('runtime.approvals')}"]`)!;
  expect(strip.textContent).toContain(t('runtime.approvalsUnavailable'));
  expect(strip.parentElement!.querySelector('button')).toBeNull();
});

test('the tracker with an unknown key claims nothing about a fee either way', () => {
  render(<TxProgress net={TESTNET} title="x" state={{ name: 'signing' }} retracted={false} supportCode="c" txHash={null} vars={{}}
    keyOverrides={{ 'tx.waitingWallet': 'zzz.unknown' as CopyKey }} result={null} againLabel="again" onAgain={() => {}} />);
  expect(document.querySelector('.tracker-main')!.textContent).toBe(t('err.noMessage')); nothingAboutFees();
});

test('the Status page with a status file carrying an unknown message key says this version has no text for it', async () => {
  const st = { kind: 'verified', body: { v: 1, network: TESTNET.id, seq: 1, issuedAt: 1, mode: 'maintenance', off: [], messageKey: 'zzz.unknown' } };
  vi.spyOn(services, 'useAppServices').mockReturnValue({ net: TESTNET, conn: 'connected', session: null, capabilities: null, pool: null, connectionError: null,
    status: { getSnapshot: () => st, hasRecentStatus: () => true, allows: () => true } } as never);
  render(<StatusPage net={TESTNET} build={{ version: 'x', commit: 'abc', network: TESTNET.id }} loadRelease={async () => null} />);
  await act(async () => { await flush(); });
  expect(screen.getByText(t('status.noMessage'))).toBeTruthy(); nothingAboutFees();
});
