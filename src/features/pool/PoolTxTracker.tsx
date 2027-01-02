import { t } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { txSucceeded } from '../../core/swap/txView.ts';
import { smallestAdd } from '../../core/pool/plan.ts';
import { NowInWallet } from '../../ui/WalletBalances.tsx';
import { TxProgress } from '../../ui/TxProgress.tsx';
import { wholeTokens } from '../../ui/wholeTokens.tsx';
import { amountText, percentText, shortAddress } from '../swap/format.ts';
import type { PoolSnapshot } from './controller.ts';
import { sharesOf } from './view.ts';

/**
 * The pool's tracker (PRD J4 step 5, J5 step 4): the shared TxProgress with
 * the result from the pallet's own event (LiquidityAdded / LiquidityRemoved)
 * and, for a deposit, the share of the pool read in the block that included it.
 */
export function PoolTxTracker({ svc, snap, onAgain }: { svc: AppServicesValue; snap: PoolSnapshot; onAgain: () => void }) {
  const tx = snap.tx;
  if (!tx) return null;
  const net = svc.net;
  const add = tx.plan.kind === 'add';
  const minAdd = snap.state ? smallestAdd(snap.state, snap.form.side) : null; // "Add at least {min}" after InsufficientLiquidityMinted
  const fee = tx.feePaid ?? (tx.record.amounts.fee ? BigInt(tx.record.amounts.fee) : null);
  const vars: Record<string, string> = {
    fee: fee === null ? t('value.unknown') : amountText(net, fee, 'PDEX', 'up'),
    amount: t('value.unknown'),
    asset: 'PDEX',
    code: tx.state.failure?.code ?? tx.record.supportCode,
    max: snap.remove.maxShares === null ? t('value.unknown') : t('pool.shares', { shares: sharesOf(snap.remove.maxShares) }),
    min: minAdd === null ? t('value.unknown') : amountText(net, minAdd, snap.form.side, 'up'),
    limit: t('value.unknown'),
  };
  const succeeded = txSucceeded(tx.state);
  const r = tx.result;
  const both = (pdex: bigint, usdt: bigint): Record<string, string> => ({ pdex: amountText(net, pdex, 'PDEX', add ? 'up' : 'down'), usdt: amountText(net, usdt, 'USDT', add ? 'up' : 'down') });
  const after = tx.after;
  const result = (
    <>
      {succeeded && r?.kind === 'amounts' && (
        <div className="result">
          {add ? (
            <>
              <p>{wholeTokens(t('pool.result.added', both(r.pdex, r.usdt)))}</p>
              <p className="positive-figure">{t('pool.result.sharesReceived', { shares: sharesOf(r.shares) })}</p>
              {after && <p>{after.tiny ? t('pool.result.shareNowTiny') : t('pool.result.shareNow', { x: percentText(after.shareBps) })}</p>}
            </>
          ) : (
            <>
              <p className="positive-figure">{wholeTokens(t('pool.result.received', both(r.pdex, r.usdt)))}</p>
              <p>{t('pool.result.sharesReturned', { shares: sharesOf(r.shares) })}</p>
            </>
          )}
        </div>
      )}
      {succeeded && r?.kind === 'unreadable' && <p>{t('pool.result.unreadable')}</p>}
      {succeeded && !r && <p>{t('pool.result.settled')}</p>}
      {tx.state.name === 'finalized' && snap.account === tx.record.account && svc.session &&
        <NowInWallet key={tx.record.id} svc={svc} address={tx.record.account} />}
    </>
  );
  return (
    <TxProgress
      net={net} title={t(add ? 'pool.tx.titleAdd' : 'pool.tx.titleRemove')} state={tx.state} retracted={tx.retracted}
      supportCode={tx.record.supportCode} txHash={tx.record.legs[0].txHash ?? null} blockNumber={tx.record.legs[0].blockNumber} vars={vars}
      keyOverrides={{ 'tx.checkWallet': 'pool.tx.checkWallet', 'err.overflow.main': 'pool.tooLarge' }}
      result={result} againLabel={t('pool.again')} otherAccount={snap.account === tx.record.account ? null : shortAddress(tx.record.account)} onAgain={onAgain}
    />
  );
}
