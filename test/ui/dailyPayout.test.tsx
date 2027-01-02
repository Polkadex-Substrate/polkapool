// @vitest-environment happy-dom
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { payoutPreview } from '../helpers/payoutPreview.ts';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { t } from '../../src/copy/en.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { BOB, ETH, moveSetup } from '../helpers/moveSetup.ts';
import { pickDirection } from '../helpers/direction.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const bridge = { hasDailyPayoutCap: true };
const setup = (sell = false) => {
  const f = moveSetup({ bridge, sell });
  if (!sell) f.c.setForm({ direction: 'out' });
  return { ...f, read: vi.spyOn(f.evm, 'dailyRemaining').mockResolvedValue(1_000_000n) };
};
function neverSent(f: ReturnType<typeof moveSetup>) {
  expect(f.chain.send).not.toHaveBeenCalled();
  if (f.chain.sendSell) expect(f.chain.sendSell).not.toHaveBeenCalled();
  expect(f.evm.send).not.toHaveBeenCalled();
  expect(f.c.getSnapshot().record).toBeNull();
}

test.each([false, true])('refuse the next unit over the shared remainder before review, sell=%s', async sell => {
  const f = setup(sell); f.read.mockResolvedValue(sell ? 1_769_630n : 999_999n);
  await f.c.review();
  expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.dailyExceeded', errorVars: { left: sell ? '1.76963 tUSDT' : '0.999999 tUSDT' } });
  neverSent(f); f.c.stop();
});

// The sale quotes 1,778,625 units. Price protection and delivery costs
// reduce the destination payout to 1,769,631. Only the payout uses capacity.
test.each([0n, 1n])('check the protected sale payout at review and again with a %s unit shortfall', async shortfall => {
  const f = setup(true);
  f.read.mockResolvedValueOnce(1_769_631n).mockResolvedValueOnce(1_769_631n - shortfall);
  await f.c.review();
  expect(f.c.getSnapshot().review).toMatchObject({ received: 1_769_631n, dailyLeft: 1_769_631n });
  f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.read).toHaveBeenCalledTimes(2);
  if (shortfall) {
    expect(f.c.getSnapshot()).toMatchObject({ error: 'move.dailyExceeded', review: null });
    neverSent(f);
  } else {
    expect(f.chain.sendSell).toHaveBeenCalledOnce();
    expect(f.chain.send).not.toHaveBeenCalled();
  }
  f.c.stop();
});

test.each([false, true])('recheck after fresh route checks and refuse a depleted cap, sell=%s', async sell => {
  const f = setup(sell); f.read.mockResolvedValueOnce(50_000_000n).mockResolvedValueOnce(0n);
  await f.c.review();
  expect(f.c.getSnapshot().review?.dailyLeft).toBe(50_000_000n);
  f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.read.mock.invocationCallOrder[1]).toBeGreaterThan(vi.mocked(f.chain.head).mock.invocationCallOrder[0]!);
  expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.dailyExhausted', errorVars: { left: '0 tUSDT' } });
  neverSent(f); f.c.stop();
});

test('the exact remaining amount is permitted, and a newer day with more room still permits it', async () => {
  const f = setup(); await f.c.review();
  expect(f.c.getSnapshot().review).toMatchObject({ dailyLeft: 1_000_000n, received: 1_000_000n });
  f.read.mockResolvedValue(50_000_000n); f.c.confirmRecipient(true); await f.c.confirm();
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.chain.send).toHaveBeenCalledTimes(1); f.c.stop();
});

test('compare destination units for PDEX with different decimals on each network', async () => {
  const f = moveSetup({ bridge, route: { asset: 'PDEX', contract: TESTNET.bridge!.tokens.PDEX, localDecimals: 12, evmDecimals: 18 } });
  f.c.setForm({ direction: 'out', asset: 'PDEX' });
  vi.spyOn(f.evm, 'dailyRemaining').mockResolvedValue(10n ** 18n - 1n);
  await f.c.review();
  expect(f.c.getSnapshot()).toMatchObject({ error: 'move.dailyExceeded', errorVars: { left: '0.999999999999999999 PDEX' } });
  neverSent(f); f.c.stop();
});

test.each(['review', 'confirm'])('%s fails closed on a read error, with no stale review', async step => {
  const f = setup();
  if (step === 'confirm') { await f.c.review(); f.c.confirmRecipient(true); }
  f.read.mockRejectedValue(new Error('offline'));
  await f.c[step as 'review' | 'confirm']();
  expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.dailyUnavailable' });
  neverSent(f); f.c.stop();
});

test('uncapped networks, incoming moves and over-limit amounts make no daily read', async () => {
  const off = moveSetup(); off.c.setForm({ direction: 'out' });
  const disabled = vi.spyOn(off.evm, 'dailyRemaining'); await off.c.review(); off.c.confirmRecipient(true); await off.c.confirm();
  expect(disabled).not.toHaveBeenCalled(); expect(off.chain.send).toHaveBeenCalledOnce(); off.c.stop();
  const f = setup(); f.c.setForm({ text: '2501' }); await f.c.review();
  expect(f.c.getSnapshot().error).toBe('move.capExceeded');
  f.c.setForm({ direction: 'in', text: '1' }); await f.c.connect(f.provider); await f.c.review();
  expect(f.c.getSnapshot().review).not.toBeNull(); expect(f.read).not.toHaveBeenCalled(); f.c.stop();
});

test('an account change during the final read cannot send', async () => {
  const f = setup(); await f.c.connect(f.provider); await f.c.review();
  expect(f.c.getSnapshot().review?.pasted).toBe(false);
  f.read.mockImplementationOnce(async () => { f.c.setAccount({ address: BOB, signer: {} }); return 50_000_000n; });
  await f.c.confirm(); neverSent(f); f.c.stop();
});

test('a halt during the final read still refuses the send', async () => {
  const f = setup(); await f.c.review(); f.c.confirmRecipient(true);
  f.read.mockImplementationOnce(async () => { f.halt(); return 50_000_000n; });
  await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.paused'); neverSent(f); f.c.stop();
});

// Only the Playwright capture run requests files, in a fresh test output directory.
test.each(['review', 'exceeded', 'exhausted', 'unavailable'] as const)('visible daily limit and reset time, %s', async state => {
  const net = { ...TESTNET, bridge: { ...TESTNET.bridge!, ...bridge } };
  const m = mountApp({ net }), user = userEvent.setup(); await settle(m);
  const read = vi.spyOn(EvmBridge.prototype, 'dailyRemaining');
  if (state === 'unavailable') read.mockRejectedValue(new Error('offline'));
  else read.mockResolvedValue(state === 'review' ? 1_200_000n : state === 'exhausted' ? 0n : 500_000n);
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await pickDirection(user, 'out');
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  await user.click(screen.getByRole('button', { name: 'Send to another address' }));
  await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  let source: HTMLElement;
  if (state === 'review') {
    const dialog = await screen.findByRole('dialog');
    const sheet = within(dialog);
    expect(sheet.getByText('The shared daily limit has 1.2 tUSDT left. It resets at 00:00 UTC. Other moves can use it up before yours arrives.')).toBeTruthy();
    expect(sheet.getByText(/2500 tUSDT/)).toBeTruthy();
    source = dialog.closest<HTMLElement>('.sheet-backdrop')!;
  } else {
    const reason = state === 'exceeded' ? t('move.dailyExceeded', { left: '0.5 tUSDT' })
      : state === 'exhausted' ? t('move.dailyExhausted', { left: '0 tUSDT' }) : t('move.dailyUnavailable');
    const error = await screen.findByText(reason);
    const warnings = {
      exhausted: 'Nothing was sent. The shared daily limit has 0 tUSDT left. Wait until it resets at 00:00 UTC.',
      exceeded: 'Nothing was sent. The shared daily limit has 0.5 tUSDT left. Move less or wait until it resets at 00:00 UTC.',
      unavailable: 'Nothing was sent. We could not check how much is left in the shared daily limit. Try again later.',
    };
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toBe(warnings[state]);
    expect(screen.queryByRole('dialog')).toBeNull();
    source = error.closest<HTMLElement>('.move-card')!;
  }
  expect(m.chain.send).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  const html = payoutPreview(source);
  const preview = document.createElement('div');
  preview.innerHTML = html;
  expect(preview.querySelector('.trade-workspace.swap-workspace')).toBeTruthy();
  if (state !== 'review') {
    const fields = preview.querySelectorAll('select');
    expect(preview.querySelector('.move-panels')!.getAttribute('data-direction')).toBe('out');
    expect(fields[0]!.value).toBe('USDT');
    expect(preview.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('1');
    expect(preview.querySelector<HTMLInputElement>('input[spellcheck="false"]')!.value).toBe(ETH);
  }
  const dir = process.env.POLKAPOOL_PAYOUT_PREVIEWS;
  if (dir) writeFileSync(join(dir, state + '.html'), html, { flag: 'wx' });
});

test('a rejected read after cancelling the review cannot replace a later notice', async () => {
  const f = setup(); await f.c.review(); f.c.confirmRecipient(true);
  f.read.mockImplementationOnce(async () => {
    f.c.closeReview(); f.c.setError('move.cancelled'); throw new Error('late failure');
  });
  await f.c.confirm(); neverSent(f);
  expect(f.c.getSnapshot().error).toBe('move.cancelled'); f.c.stop();
});

test('a replacement review has its own current remaining amount and requires a new confirmation', async () => {
  const f = setup(); await f.c.review(); f.c.confirmRecipient(true);
  vi.mocked(f.chain.fee).mockResolvedValue(100_000n);
  f.read.mockResolvedValue(1_500_000n);
  await f.c.confirm(); neverSent(f);
  expect(f.c.getSnapshot()).toMatchObject({ review: { dailyLeft: 1_500_000n }, recipientConfirmed: false, error: 'move.changed' });
  f.c.stop();
});

test('the refusal notice names the remaining amount and reset and says nothing was sent', () => {
  expect(t('move.dailyExceeded', { left: '0.001 tUSDT' })).toMatch(/^Nothing was sent\. .*0\.001 tUSDT.*00:00 UTC/);
  expect(t('move.dailyUnavailable')).toContain('Nothing was sent');
});
