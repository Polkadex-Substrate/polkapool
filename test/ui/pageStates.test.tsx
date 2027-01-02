// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import * as services from '../../src/ui/AppServices.tsx';
import { SwapPage } from '../../src/features/swap/SwapPage.tsx';
import { PoolPage } from '../../src/features/pool/PoolPage.tsx';
import { ActivityPage } from '../../src/features/activity/ActivityPage.tsx';
import { SwapController } from '../../src/features/swap/controller.ts';
import { PoolController } from '../../src/features/pool/controller.ts';
import { WalletController } from '../../src/wallets/walletController.ts';
import { ActivityStore } from '../../src/features/activity/store.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { t } from '../../src/copy/en.ts';
import { nb } from '../helpers/nb.ts';

const hash = (b: Uint8Array) => blake2AsU8a(b, 512), account = encodeSs58(new Uint8Array(32).fill(7), hash);
const stops: Array<() => void> = [];
afterEach(() => { cleanup(); stops.splice(0).forEach((s) => s()); vi.restoreAllMocks(); });
async function setup(net = TESTNET) {
  const f = fakeSession(), timers = manualTimers(), storage = memoryStorage(), activity = new ActivityStore(storage, net.id);
  const deps = { session: f.session, net, hash, activity, storage, ...timers, statusAllows: () => true, statusAllowsAdd: () => true,
    configOk: true, approvalsAllowed: true, now: () => 1000, randomId: () => 'abcd1234', appCommit: 'abc' };
  const swap = new SwapController(deps), pool = new PoolController(deps);
  const wallet = new WalletController({ win: { injectedWeb3: { k: { enable: async () => ({ signer: {}, accounts: { get: async () => [{ address: account }] } }) } } }, storage, hash, genesisHash: net.genesisHash, ...timers });
  swap.start(); pool.start(); f.emitHead(10); swap.setAccount({ address: account, signer: {} }); pool.setAccount({ address: account, signer: {} }); await wallet.connect('k');
  await flush(); swap.setText('10'); timers.runAll(); pool.setAddText('PDEX', '10'); await flush();
  const svc: services.AppServicesValue = { net, swap, pool, wallet, hash, session: f.session, conn: 'connected', capabilities: null, activity, configOk: true, appCommit: 'abc', connectionError: null, sessionLoadFailed: false, retryConnection: () => {}, hashLoadFailed: false, retryHash: () => {}, move: null, loadMove: () => {}, moveLoadFailed: false, moveGate: { allows: () => true, allowsRoute: () => true }, statusAllows: () => true, factories: { ...timers, now: () => 1000, connect: async () => f.session, loadHash: async () => hash, win: null, storage, random: () => 0.5, randomId: () => 'abcd1234' }, approvalsAllowed: true };
  vi.spyOn(services, 'useAppServices').mockReturnValue(svc); stops.push(() => { swap.stop(); pool.stop(); wallet.stop(); });
  return { f, swap, pool, svc, timers };
}
test('pool displays missing holdings and estimates without assuming zero, then stale estimates as updating', async () => {
  const m = await setup(); const snapshot = m.pool.getSnapshot();
  vi.spyOn(m.pool, 'getSnapshot').mockReturnValue({ ...snapshot, held: null, position: null, notice: 'swap.accountChanged', fresh: false });
  render(<MemoryRouter><PoolPage /></MemoryRouter>);
  expect(screen.getByText(t('swap.accountChanged'))).toBeTruthy(); expect(screen.getByText(t('value.updating'))).toBeTruthy(); expect(screen.getAllByText(t('value.unknown')).length).toBeGreaterThan(0);
  cleanup(); vi.mocked(m.pool.getSnapshot).mockReturnValue({ ...snapshot, form: { ...snapshot.form, tab: 'remove', percent: 25 }, fresh: false,
    remove: { ...snapshot.remove, plan: { kind: 'remove', pair: ['Native', { WithId: '777001' }], shares: 1n, expectedPdex: 1n, expectedUsdt: 1n, pdexMin: 1n, usdtMin: 1n, withdrawTo: account } } });
  render(<MemoryRouter><PoolPage /></MemoryRouter>); expect(document.querySelector('.pool-out .updating')).toBeTruthy();
});
test('pool review can stay visible while wallet selection is unavailable', async () => {
  const m = await setup(); m.pool.openReview();
  const w = m.svc.wallet!; vi.spyOn(w, 'getSnapshot').mockReturnValue({ ...w.getSnapshot(), selected: null });
  render(<MemoryRouter><PoolPage /></MemoryRouter>); expect(screen.getByRole('dialog', { name: t('pool.review.addTitle') })).toBeTruthy();
});
test('history never assigns pool amounts from another pair when USDT is unconfigured', async () => {
  const m = await setup({ ...TESTNET, assets: { ...TESTNET.assets, USDT: null } }), txHash = `0x${'11'.repeat(32)}`;
  m.svc.activity.upsert({ v: 1, id: 'abcd1234', network: TESTNET.id, account, kind: 'poolAdd', createdMs: 1, updatedMs: 1, state: 'broadcast',
    legs: [{ chain: 'polkadex', kind: 'poolAdd', state: 'broadcast', txHash, sentBlock: 10 }], amounts: {}, appCommit: 'abc', supportCode: 'abcd' });
  vi.spyOn(m.f.session, 'verify').mockResolvedValue({ found: true, finalized: true, blockHash: txHash, blockNumber: 11, outcome: { ok: true }, swap: null, feePaid: null,
    liquidity: { kind: 'added', amount1: 1n, amount2: 2n, shares: 1n, pool: ['Native', { WithId: '999' }], lpToken: '256008' } });
  render(<ActivityPage />); await act(async () => { await flush(); });
  expect(m.svc.activity.getSnapshot()[0]?.state).toBe('finalized'); expect(m.svc.activity.getSnapshot()[0]?.amounts.pdexActual).toBeUndefined();
});
test('empty exact-output entry keeps Swap disabled; Enter before a quote does not submit', async () => {
  const m = await setup(), user = userEvent.setup(); m.swap.setKind('exactOut'); m.swap.setText('');
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  const action = screen.getByRole('button', { name: t('nav.swap') }) as HTMLButtonElement;
  expect(action.disabled).toBe(true);
  await user.click(action);
  fireEvent.submit(document.querySelector('form')!); expect(m.f.sent).toHaveLength(0);
});
test('the swap screen can return from a rejected approval to an empty form', async () => {
  const m = await setup(), user = userEvent.setup(); m.swap.openReview(); await m.swap.confirm(); m.f.sent[0]!.h.emit({ type: 'walletRejected' });
  render(<MemoryRouter><SwapPage /></MemoryRouter>); await user.click(screen.getByRole('button', { name: t('swap.again') }));
  expect((screen.getByLabelText(/You pay/) as HTMLInputElement).value).toBe('');
});
test('the price protection link in quote details opens the settings controls', async () => {
  await setup(); const user = userEvent.setup(); render(<MemoryRouter><SwapPage /></MemoryRouter>);
  await user.click(document.querySelector('.details-row summary')!); await user.click(screen.getByRole('button', { name: '0.5%' }));
  expect(screen.getByRole('heading', { name: t('swap.settingsTitle') })).toBeTruthy();
});
test('unknown USDT configuration renders pool figures without crashing; both tokens name the network', async () => {
  const m = await setup({ ...TESTNET, isTestnet: false, assets: { ...TESTNET.assets, USDT: null } });
  render(<MemoryRouter><PoolPage /></MemoryRouter>); expect(screen.getAllByText(TESTNET.label, { selector: '.token-name' })).toHaveLength(2);
  cleanup(); render(<MemoryRouter><SwapPage /></MemoryRouter>); expect(screen.getAllByText(TESTNET.label, { selector: '.token-name' })).toHaveLength(2); expect(m.f.sent).toHaveLength(0);
});
test.each([false, true])('swap distinguishes a quote still unknown from an unavailable quote (%s)', async (quoteFailed) => {
  const m = await setup(), snapshot = m.swap.getSnapshot();
  vi.spyOn(m.swap, 'getSnapshot').mockReturnValue({ ...snapshot, quote: null, quoteFailed, notice: 'swap.accountChanged' });
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  expect(screen.getByText(t(quoteFailed ? 'value.none' : 'value.unknown'))).toBeTruthy(); expect(screen.getByText(t('swap.accountChanged'))).toBeTruthy();
});
test('swap details with an unreadable rate and unavailable fee say unknown', async () => {
  const m = await setup(), snapshot = m.swap.getSnapshot();
  vi.spyOn(m.swap, 'getSnapshot').mockReturnValue({ ...snapshot, fee: null, quote: { ...snapshot.quote!, amountIn: 0n } });
  render(<MemoryRouter><SwapPage /></MemoryRouter>); expect(screen.getAllByText(t('value.unknown')).length).toBeGreaterThan(0);
});
test.each(['swap', 'pool'] as const)('%s settings ignore targetless events and close with the visible close button or outside click', async (kind) => {
  const m = await setup(), user = userEvent.setup(), add = vi.spyOn(document, 'addEventListener');
  render(<MemoryRouter>{kind === 'swap' ? <SwapPage /> : <PoolPage />}</MemoryRouter>);
  const gear = screen.getByRole('button', { name: t('swap.settings') }); await user.click(gear);
  const handler = [...add.mock.calls].reverse().find(([name]) => name === 'pointerdown')![1] as EventListener;
  act(() => handler(new Event('pointerdown'))); expect(screen.getByRole('heading', { name: t('swap.settingsTitle') })).toBeTruthy();
  if (kind === 'swap') {
    await user.click(screen.getByRole('checkbox', { name: t('swap.keepMinToggle', { walletMin: nb('1 PDEX') }) })); expect(m.swap.getSnapshot().form.keepAlive).toBe(false);
  }
  await user.click(screen.getByRole('button', { name: t('wallet.close') })); expect(document.activeElement).toBe(gear);
  await user.click(gear); fireEvent.pointerDown(gear); expect(screen.getByRole('heading', { name: t('swap.settingsTitle') })).toBeTruthy();
  fireEvent.pointerDown(document.body); expect(screen.queryByRole('heading', { name: t('swap.settingsTitle') })).toBeNull();
});

test('a missing local asset cannot offer a token choice or reverse into an unconfigured pair', async () => {
  const m = await setup({ ...TESTNET, assets: { ...TESTNET.assets, USDT: null } });
  render(<MemoryRouter><SwapPage /></MemoryRouter>);
  expect(document.querySelector('.swap-form select')).toBeNull();
  expect(screen.getAllByText(TESTNET.label, { selector: '.token-name' })).toHaveLength(2);
  expect(screen.getByRole('button', { name: t('swap.flip') }).getAttribute('aria-disabled')).toBe('true');
  act(() => m.swap.selectLocal('USDT'));
  expect(m.swap.getSnapshot().form.from).toBe('PDEX');
  expect(m.swap.getSnapshot().preflight.issues[0]?.code).toBe('config');
  expect(m.f.sent).toHaveLength(0);
});
