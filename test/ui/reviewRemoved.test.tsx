// @vitest-environment happy-dom
// MON-15 (design 12.1): selling below the wallet minimum shows what the network really leaves.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ReviewSheet } from '../../src/features/swap/ReviewSheet.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { buildReview } from '../../src/core/swap/review.ts';
import { t } from '../../src/copy/en.ts';
import { figure } from '../helpers/nb.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const P = 10n ** 12n;
const svc = { net: TESTNET } as AppServicesValue;
function sheet(opts: { free: bigint; paid: bigint; fee: bigint | null; keepAlive: boolean }) {
  const model = buildReview({ kind: 'exactIn', from: 'PDEX', to: 'USDT', quote: { amountIn: opts.paid, amountOut: 5_000_000n, reserveIn: 1000n * P, reserveOut: 10n ** 12n }, protectionBps: 50, fee: opts.fee,
    balances: { native: { free: opts.free, reserved: 0n, frozen: 0n }, usdt: { balance: 0n, status: 'none' } }, keepAlive: opts.keepAlive, minBalancePdex: P, limits: TESTNET.limits });
  const c: any = { cancelReview: vi.fn(), confirm: vi.fn(), setAcknowledged: vi.fn(), setRetyped: vi.fn() };
  const s: any = { confirmEnabled: true, preflight: { issues: [] }, review: { model, notice: null, deviationBps: null, singleSource: false, checking: false, acknowledged: false, retyped: '', typedText: '1', plan: { sendTo: 'short' }, call: { section: 'assetConversion', method: 'swap', args: {}, callHex: '0x00' } } };
  return render(<ReviewSheet svc={svc} s={s} c={c} account={null} />);
}
const row = (_view: ReturnType<typeof sheet>) => screen.getByText(t('swap.leftAfterOf', { asset: 'PDEX' })).closest('div')!;
const warn = () => document.querySelector('p.note.note-warn');

test('free 10, paying 9.4, fee 0.01, keep-minimum off: "0 PDEX", the row note and the removed warning, never 0.59', () => {
  const v = sheet({ free: 10n * P, paid: 94n * P / 10n, fee: P / 100n, keepAlive: false });
  const r = row(v);
  expect(r.querySelector('dd')!.textContent).toContain('0\u00a0PDEX');
  expect(r.querySelector('span.dd-note')!.textContent).toBe(t('swap.leftAfterRemoved', { amount: '0.59\u00a0PDEX' }));
  expect(figure('0\u00a0PDEX')('', r.querySelector('dd'))).toBe(true);
  expect(warn()!.textContent?.replaceAll('\u00a0', ' ')).toBe('This swap leaves about 0.59 PDEX. That is below the wallet minimum of 1 PDEX. The network takes the PDEX left in your wallet. You do not get it back. To keep it, go back and turn off "Allow my wallet to go below 1 PDEX".');
  expect(warn()!.querySelector('.review-number')?.textContent).toBe('0.59');
  expect(warn()!.textContent).toBe(t('swap.review.removedWarn', { amount: '0.59\u00a0PDEX', walletMin: '1\u00a0PDEX' }));
  expect(screen.queryByText(t('swap.keepMinWarn', { walletMin: '1\u00a0PDEX' }))).toBeNull(); expect(warn()!.getAttribute('role')).toBeNull();
});
test('keep-minimum off with the remainder at or above the minimum, or exactly zero: amount as today and the old warning, no row note', () => {
  for (const paid of [5n * P, 899n * P / 100n]) {
    const v = sheet({ free: 10n * P, paid, fee: P / 100n, keepAlive: false });
    expect(row(v).querySelector('span.dd-note')).toBeNull(); expect(warn()!.textContent).toBe(t('swap.keepMinWarn', { walletMin: '1\u00a0PDEX' })); cleanup();
  }
  const zero = sheet({ free: 10n * P, paid: 10n * P - P / 100n, fee: P / 100n, keepAlive: false });
  expect(row(zero).querySelector('dd')!.textContent).toContain('0\u00a0PDEX'); expect(row(zero).querySelector('span.dd-note')).toBeNull();
  expect(warn()!.textContent).toBe(t('swap.keepMinWarn', { walletMin: '1\u00a0PDEX' }));
});
test('keep-minimum on: no warning, no note. Fee unknown: not known yet and the old warning', () => {
  const on = sheet({ free: 10n * P, paid: 5n * P, fee: P / 100n, keepAlive: true });
  expect(warn()).toBeNull(); expect(row(on).querySelector('span.dd-note')).toBeNull(); cleanup();
  const unknown = sheet({ free: 10n * P, paid: 94n * P / 10n, fee: null, keepAlive: false });
  expect(row(unknown).querySelector('dd')!.textContent).toContain(t('value.unknown')); expect(warn()!.textContent).toBe(t('swap.keepMinWarn', { walletMin: '1\u00a0PDEX' }));
});
