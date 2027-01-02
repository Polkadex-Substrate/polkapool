import { t } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { txSucceeded } from '../../core/swap/txView.ts';
import { NowInWallet } from '../../ui/WalletBalances.tsx';
import { TxProgress } from '../../ui/TxProgress.tsx';
import { wholeTokens } from '../../ui/wholeTokens.tsx';
import type { SwapSnapshot } from './controller.ts';
import { amountText, shortAddress, symbolOf } from './format.ts';

/**
 * The swap's tracker (PRD J3 step 4): the shared TxProgress with the swap's
 * variables and its result, the SwapExecuted event's exact amounts (FR-S6).
 */
export function TxTracker({ svc, snap, onAgain, titleLevel }: { svc: AppServicesValue; snap: SwapSnapshot; onAgain: () => void; titleLevel?: 2 | 3 }) {
  const tx = snap.tx;
  if (!tx) return null;
  const net = svc.net;
  const fee = tx.feePaid ?? (tx.record.amounts.fee ? BigInt(tx.record.amounts.fee) : null);
  const vars: Record<string, string> = {
    fee: fee === null ? t('value.unknown') : amountText(net, fee, 'PDEX', 'up'),
    amount: snap.quote ? amountText(net, snap.quote.amountOut, tx.to, 'down') : t('value.unknown'),
    asset: symbolOf(net, tx.from),
    code: tx.state.failure?.code ?? tx.record.supportCode,
    max: snap.preflight.max === null ? t('value.unknown') : amountText(net, snap.preflight.max, tx.from, 'down'),
    min: amountText(net, net.assets.PDEX.minBalance, 'PDEX', 'up'),
    limit: t('value.unknown'),
  };
  const succeeded = txSucceeded(tx.state);
  const r = tx.result;
  const result = (
    <>
      {succeeded && r?.kind === 'amounts' && (
        <div className="result">
          <p className="positive-figure">{wholeTokens(t('swap.result.received', { amount: amountText(net, r.received, tx.to, 'down') }))}</p>
          <p>{wholeTokens(t('swap.result.paid', { amount: amountText(net, r.paid, tx.from, 'up') }))}</p>
        </div>
      )}
      {succeeded && r?.kind === 'unreadable' && <p>{t('swap.result.unreadable')}</p>}
      {tx.state.name === 'finalized' && snap.account === tx.record.account && svc.session &&
        <NowInWallet key={tx.record.id} svc={svc} address={tx.record.account} />}
    </>
  );
  return (
    <TxProgress
      net={net} title={t('tx.title')} {...(titleLevel ? { titleLevel } : {})} state={tx.state} retracted={tx.retracted} supportCode={tx.record.supportCode}
      txHash={tx.record.legs[0].txHash ?? null} blockNumber={tx.record.legs[0].blockNumber} vars={vars} result={result} againLabel={t('swap.again')}
      otherAccount={snap.account === tx.record.account ? null : shortAddress(tx.record.account)} onAgain={onAgain}
    />
  );
}
