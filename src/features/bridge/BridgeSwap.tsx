import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { t, tKey } from '../../copy/en.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { useWalletMenu } from '../../ui/WalletMenu.tsx';
import { useModalDialog } from '../../ui/useModalDialog.ts';
import { Listbox, focusListbox } from '../../ui/Listbox.tsx';
import { toDecimalString } from '../../core/amounts/format.ts';
import { percentText, symbolOf } from '../swap/format.ts';
import type { AssetKey } from '../../config/networks.ts';
import { browserEvent, EvmWalletStore, type EvmWallet, type EvmWindowLike } from '../../wallets/eip6963.ts';
import { detectEnvironment, type EnvWindowLike } from '../../wallets/environment.ts';
import { moveExpired, type MoveController, type MoveReview } from './controller.ts';
import { arrivalSpend } from '../../core/bridge/amount.ts';
import { Link } from 'react-router-dom';
import type { MoveRecord } from './controller.ts';
import type { SwapController } from '../swap/controller.ts';
import { sameAccount } from '../../core/encoding/ss58.ts';
import { routeLegs, routeMoveOf, swapLegOf, type RouteKind } from './route.ts';

interface BridgeProps { svc: AppServicesValue | null; localSwap: ReactNode; onLocal: () => void; route?: RouteKind | null }
export function BridgeSwap({ svc, localSwap, onLocal, route = null }: BridgeProps) {
  if (!svc?.move || !svc.swap) return <section className="card"><h1>{t('move.title')}</h1><p role="status">{t('conn.connecting')}</p></section>;
  return <BridgeWorkspace svc={svc} c={svc.move} swap={svc.swap} localSwap={localSwap} onLocal={onLocal} route={route} />;
}

function BridgeWorkspace({ svc, c, swap, localSwap, onLocal, route }: { svc: AppServicesValue; c: MoveController; swap: SwapController; localSwap: ReactNode; onLocal: () => void; route: RouteKind | null }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  useEffect(() => { c.startRoute(route); }, [c, route]);
  const local = useSyncExternalStore(swap.subscribe, swap.getSnapshot, swap.getSnapshot);
  const menu = useWalletMenu();
  const { stage, outAsset, swapFirst } = s.workspace;
  const setStage = (stage: typeof s.workspace.stage) => c.setWorkspace({ stage });
  const setOutAsset = (outAsset: AssetKey | null) => c.setWorkspace({ outAsset });
  const setSwapFirst = (swapFirst: boolean) => c.setWorkspace({ swapFirst });
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryHash, setRecoveryHash] = useState('');
  const other: AssetKey = s.form.asset === 'PDEX' ? 'USDT' : 'PDEX';
  const pending = c.pending();
  const r = s.record;
  const restoring = s.checkpoint !== null && local.tx?.record.id !== s.checkpoint.id;
  const proceeds = restoring
    ? s.checkpoint?.account === s.account && s.recovered !== null ? { asset: s.checkpoint.to, amount: s.recovered, account: s.checkpoint.account } : null
    : local.tx?.state.name === 'finalized' && local.tx.result?.kind === 'amounts' && local.tx.to === outAsset && local.tx.record.account === s.account
      ? { asset: local.tx.to, amount: local.tx.result.received, account: local.tx.record.account } : null;
  const prefillSwap = (asset: AssetKey, amount: string) => {
    if (local.tx && local.tx.state.name !== 'finalized' && !['failed', 'rejected', 'invalid', 'dropped'].includes(local.tx.state.name)) {
      setError('move.swapPending'); return false;
    }
    swap.resetTx();
    if (swap.getSnapshot().form.from !== asset) swap.flip();
    swap.setKind('exactIn'); swap.setText(amount); return true;
  };
  const beginSwap = (asset: AssetKey, amount: string) => {
    if (!c.allowsRoute(s.form.direction)) { setError('move.paused'); return false; }
    return prefillSwap(asset, amount);
  };
  // "Swap it back" after a one-approval sale: a normal swap on Polkadex, prefilled and reviewed there.
  const swapBack = (leftover: bigint) => {
    const usdt = svc.net.assets.USDT!;
    const spend = arrivalSpend(leftover, 'USDT', local.balances, usdt.minBalance, local.fee, svc.net.limits.feeBufferBps);
    if (spend <= 0n) { setError('move.smallProceeds'); return; }
    if (prefillSwap('USDT', toDecimalString(spend, usdt.decimals))) onLocal();
  };
  const sellMode = c.sellMode();
  // The exact leftover of this account's one-approval sale, once read from the events.
  const leftover = r?.sell?.leftover && r.sender === s.account && BigInt(r.sell.leftover) !== 0n ? BigInt(r.sell.leftover) : null;
  const startOut = async () => {
    setChecking(true); setError(null);
    try {
      await c.checkRoute(s.form.asset, true);
      if (beginSwap(other, s.form.text)) { setOutAsset(s.form.asset); setStage('localOut'); }
    } catch (e) { setError(e instanceof Error ? e.message : 'move.unavailable'); }
    finally { setChecking(false); }
  };
  const continueOut = async (proceeds: { asset: AssetKey; amount: bigint; account: string }) => {
    const tx = swap.getSnapshot().tx;
    setChecking(true); setError(null);
    try {
      const route = await c.checkRoute(proceeds.asset);
      if (c.getSnapshot().account !== proceeds.account || swap.getSnapshot().tx !== tx || c.getSnapshot().checkpoint !== s.checkpoint) throw new Error('move.accountChanged');
      const fee = route.collector === s.account ? 0n : route.tokenFee;
      const keep = proceeds.asset === 'USDT' ? svc.net.assets.USDT!.minBalance : 0n;
      const amount = proceeds.amount - fee - keep;
      if (amount <= 0n) throw new Error('move.smallProceeds');
      c.setForm({ direction: 'out', asset: proceeds.asset, text: toDecimalString(amount, route.localDecimals) });
      setSwapFirst(false); setStage('move');
    } catch (e) { setError(e instanceof Error ? e.message : 'move.unavailable'); }
    finally { setChecking(false); }
  };
  // EIP-6963 discovery runs only while this screen is open (FR-W2).
  const factories = svc.factories;
  const store = useMemo(() => new EvmWalletStore({ win: () => factories.win as unknown as EvmWindowLike | null, makeEvent: factories.makeEvent ?? browserEvent }), [factories]);
  useEffect(() => { store.start(); return () => store.stop(); }, [store]);
  const evmWallets = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [picking, setPicking] = useState(false);
  const chain = svc.net.bridge!.chainName; // this screen exists only with a bridge configuration
  const phone = detectEnvironment(factories.win as unknown as EnvWindowLike | null).mobile;
  const evmName = (w: EvmWallet) => w.name || t('move.browserWallet');
  const connectWith = (w: EvmWallet | null) => { setPicking(false); void c.connect(w?.provider ?? null, w ? evmName(w) : ''); };
  // Wallets answer the request a moment later; reading the snapshot on the next tick lets the
  // announcers win over the legacy window.ethereum entry that is shown until they do.
  const connectEvm = () => {
    store.request();
    setTimeout(() => {
      const list = store.getSnapshot();
      if (list.length > 1) { setPicking(true); return; }
      connectWith(list[0] ?? null);
    }, 0);
  };
  const pickerBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (picking) focusListbox(pickerBox.current!); }, [picking]);
  return <>
    <section className="card move-card" aria-labelledby="move-title">
      <h1 id="move-title" className="card-title">{t(route === 'buy' ? 'route.buy' : route === 'sell' ? 'route.sell' : 'move.title')}</h1>
      <p className="muted">{route ? t(route === 'buy' ? 'route.buyIntro' : 'route.sellIntro', { chain }) : t('move.intro')}</p>
      {route ? <ol className="move-steps route-tracker" aria-label={t('route.tracker')}>
        {routeLegs({ route, oneApproval: sellMode, move: routeMoveOf(route, r, pending, s.routeSince),
          swap: swapLegOf({ checkpointId: s.checkpoint?.id ?? null, txId: local.tx?.record.id ?? null, txState: local.tx?.state.name ?? null, checkpointFailed: s.checkpointFailed, recovered: s.recovered !== null }) })
          .map((leg) => <li key={leg.key} aria-current={leg.state === 'active' ? 'step' : undefined}>{t(`route.leg.${leg.key}`, { chain })}<span className={`route-leg route-leg-${leg.state}`}>{t(`route.state.${leg.state}`)}</span></li>)}
      </ol> : <ol className="move-steps" aria-label={t('move.steps')}>
        {sellMode ? <li>{t('move.stepSellOne')}</li> : <>
          {s.form.direction === 'out' && (swapFirst || stage === 'localOut') && <li>{t('move.stepSwap')}</li>}
          <li>{t(s.form.direction === 'in' ? 'move.stepIn' : 'move.stepOut')}</li>
        </>}
        <li>{t('move.stepDelivery')}</li>
        {s.form.direction === 'in' && <li>{t('move.stepSwap')}</li>}
      </ol>}
      <p className="note">{t('move.separate')}</p>
      {stage === 'move' && <>
        <fieldset disabled={pending || s.busy || checking} className="move-fields">
          {!route && <>
            <label>{t('move.direction')}<select className="input" value={s.form.direction} onChange={(e) => { c.setForm({ direction: e.target.value as 'in' | 'out', text: '' }); setError(null); }}>
              <option value="in">{t('move.in')}</option><option value="out">{t('move.out')}</option>
            </select></label>
            <label>{t('move.token')}<select className="input" value={s.form.asset} onChange={(e) => c.setForm({ asset: e.target.value as AssetKey, text: '' })}>
              <option value="PDEX">{symbolOf(svc.net, 'PDEX')}</option><option value="USDT">{symbolOf(svc.net, 'USDT')}</option>
            </select></label>
          </>}
          {s.form.direction === 'out' && !route && <label className="check"><input type="checkbox" checked={swapFirst} onChange={(e) => { setSwapFirst(e.target.checked); c.setForm({ text: '' }); }} />{t('move.swapFirst', { asset: symbolOf(svc.net, other) })}</label>}
          <label>{t('move.amount', { asset: symbolOf(svc.net, swapFirst && s.form.direction === 'out' ? other : s.form.asset) })}
            <input className="input" inputMode="decimal" autoComplete="off" placeholder="0.00" value={s.form.text} onChange={(e) => c.setForm({ text: e.target.value })} />
          </label>
          {s.form.direction === 'in' && !s.account && <>
            <p className="small muted">{t('move.pasteHint')}</p>
            <label>{t('move.pasteRecipient')}<input className="input" spellCheck={false} autoComplete="off" placeholder="es" value={s.pastedRecipient} onChange={(e) => c.setPastedRecipient(e.target.value)} /></label>
          </>}
          {s.form.direction === 'out' && <label>{t('move.recipient')}<input className="input" spellCheck={false} autoComplete="off" placeholder={s.evmAccount ?? '0x'} value={s.form.recipient} onChange={(e) => c.setForm({ recipient: e.target.value.trim() })} /></label>}
        </fieldset>
        <div className="move-wallets">
          <button className="btn btn-secondary" disabled={!svc.approvalsAllowed || s.busy} onClick={() => menu.setOpen(true)}>{t(s.account ? 'move.polkadexConnected' : 'move.connectPolkadex')}</button>
          <button className="btn btn-secondary" disabled={!svc.approvalsAllowed || s.busy} onClick={connectEvm}>{t(s.evmAccount ? 'move.ethereumConnected' : 'move.connectEthereum')}</button>
          {s.evmAccount && <button className="btn btn-ghost" disabled={s.busy} onClick={() => c.disconnectEvm()}>{t('move.disconnectEthereum')}</button>}
        </div>
        {picking && <div role="group" aria-label={t('move.chooseEthereum')} ref={pickerBox}>
          <p className="small">{t('move.chooseEthereum')}</p>
          <Listbox label={t('move.chooseEthereum')} className="evm-picker">{evmWallets.map((w) => <li key={w.id} role="presentation">
            <button type="button" role="option" aria-selected={false} className="option" onClick={() => connectWith(w)}>
              {w.icon ? <img className="evm-icon" src={w.icon} alt="" /> : <span className="evm-icon" aria-hidden="true" />}<span>{evmName(w)}</span>
            </button></li>)}</Listbox>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(false)}>{t('wallet.close')}</button>
        </div>}
        {s.form.direction === 'in' && !s.evmAccount && chain && <p className="small muted">{t('move.chainPrompt', { chain })}</p>}
        {s.evmWrongChain && <button className="btn btn-secondary" disabled={s.busy} onClick={() => void c.switchEvmChain()}>{t('move.switchChain', { chain })}</button>}
        {s.form.direction === 'in' && s.account && <p className="small move-address">{t('move.receivingWallet')} <code>{s.account}</code></p>}
        {s.evmAccount && <p className="small move-address">{t('move.ethereumWallet')} <code>{s.evmAccount}</code></p>}
        {!pending && <button className="btn btn-cta" disabled={s.busy || checking || !svc.approvalsAllowed} onClick={() => { if (swapFirst && s.form.direction === 'out' && !sellMode) void startOut(); else void c.review(); }}>{t(s.busy || checking ? 'move.checking' : sellMode ? 'move.sell.review' : swapFirst && s.form.direction === 'out' ? 'move.startSwap' : 'move.review')}</button>}
        {r && <MoveProgress svc={svc} c={c} />}
        {leftover !== null && <div className="move-leftover">
          <button className="btn btn-secondary" disabled={pending || s.busy || checking} onClick={() => void continueOut({ asset: 'USDT', amount: leftover, account: r!.sender })}>{t('move.sell.moveToo')}</button>
          <button className="btn btn-secondary" disabled={s.busy || checking} onClick={() => swapBack(leftover)}>{t('move.sell.swapBack')}</button>
          {pending && <p className="small muted">{t('move.sell.moveTooLater')}</p>}
        </div>}
        {r?.state === 'delivered' && r.form.direction === 'in' && s.form.direction === 'in' && s.checkpoint?.sourceMoveId !== r.id && <button className="btn btn-cta" disabled={r.recipient !== s.account || s.busy} onClick={() => {
          // Only what the arrival can spend: the wallet minimum and the fee reserve stay.
          const spend = arrivalSpend(BigInt(r.received), r.form.asset, local.balances, svc.net.assets[r.form.asset]!.minBalance, local.fee, svc.net.limits.feeBufferBps);
          if (spend <= 0n) { setError('move.smallProceeds'); return; }
          if (beginSwap(r.form.asset, toDecimalString(spend, r.route.localDecimals))) setStage('localIn');
        }}>{t('move.continueSwap')}</button>}
      </>}
      {stage !== 'move' && <>
        <p>{t(stage === 'localIn' ? 'move.arrivedForSwap' : 'move.swapThenMove')}</p>
        <button className="btn btn-secondary" onClick={() => setStage('move')}>{t('move.back')}</button>
        {restoring && <><p>{t('move.restoreSwap')}</p><button className="btn btn-secondary" disabled={s.busy || !s.checkpoint?.hash || s.checkpoint.account !== s.account} onClick={() => void c.checkPreviousSwap()}>{t('move.checkSwap')}</button></>}
        {restoring && s.checkpointFailed && <button className="btn btn-secondary" disabled={s.busy || s.checkpoint?.account !== s.account} onClick={() => c.retryFailedSwap()}>{t('move.retrySwap')}</button>}
        {restoring && !s.checkpoint?.hash && <div><label>{t('move.recoverHash')}<input className="input" value={recoveryHash} onChange={(e) => setRecoveryHash(e.target.value)} /></label><button className="btn btn-secondary" disabled={s.busy || s.checkpoint?.account !== s.account} onClick={() => c.recoverSwapHash(recoveryHash)}>{t('move.recover')}</button></div>}
        {stage === 'localOut' && <button className="btn btn-cta" disabled={checking || !proceeds} onClick={() => void continueOut(proceeds!)}>{t('move.continueMove')}</button>}
      </>}
      {(s.error || error) && <p className="issue issue-block" role="alert">{tKey(error ?? s.error!, { chain, ...(error ? {} : s.errorVars) })}</p>}
      {s.error === 'move.noEvmWallet' && phone && <p className="small">{t('move.noEvmWalletPhone')}</p>}
      {!s.saved && <p role="alert">{t('move.notSaved')}</p>}
    </section>
    {stage !== 'move' && !restoring && localSwap}
    {s.review && <MoveReviewSheet c={c} review={s.review} svc={svc} />}
  </>;
}

export function MoveHistory({ svc, c }: { svc: AppServicesValue; c: MoveController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const account = s.account, hash = svc.hash;
  if (!account || !hash) return null;
  const records = s.history.filter((r) => sameAccount(r.form.direction === 'in' ? r.recipient : r.sender, account, hash));
  return <section aria-label={t('move.historyTitle')}>
    {records.map((r) => <MoveProgress key={r.id} svc={svc} c={c} record={r} />)}
  </section>;
}

export function MoveProgress({ svc, c, record }: { svc: AppServicesValue; c: MoveController; record?: MoveRecord }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot), r = record ?? s.record;
  const [hash, setHash] = useState('');
  if (!r) return null;
  const windowSeconds = svc.net.bridge?.timeoutSeconds ?? 0;
  const expired = windowSeconds > 0 && moveExpired(r, svc.factories.now(), windowSeconds);
  return <div className="move-progress" role="status" aria-live="polite">
    <h2>{t('move.progressTitle')}</h2>
    <p>{tKey(`move.state.${r.state}`)}</p>
    {r.sell && ['delivery', 'delivered'].includes(r.state) && <p>{r.sell.leftover === null ? t('move.sell.leftoverUnknown')
      : t('move.sell.leftover', { amount: `${toDecimalString(BigInt(r.sell.leftover), r.route.localDecimals)} ${symbolOf(svc.net, 'USDT')}` })}</p>}
    {r.state === 'delivery' && (expired
      ? <><p className="issue issue-block">{t('move.expired', { hours: String(windowSeconds / 3600) })}</p><Link to="/help">{t('help.q.expired')}</Link></>
      : <p className="muted">{t(svc.factories.now() - r.created > 3600_000 ? 'move.delayed' : 'move.wait')}</p>)}
    <dl className="kv"><div><dt>{t('move.receivingWallet')}</dt><dd className="move-address">{r.recipient}</dd></div>
      <div><dt>{t('move.reference')}</dt><dd className="move-address">{r.hash ?? t('value.unknown')}</dd></div>
      {r.commitment && <div><dt>{t('move.deliveryReference')}</dt><dd className="move-address">{r.commitment}</dd></div>}
    </dl>
    {r.hash && r.form.direction === 'in' && <a href={`https://sepolia.etherscan.io/tx/${r.hash}`} target="_blank" rel="noreferrer">{t('move.viewSource')}</a>}
    {r.state === 'unknown' && !r.hash && <div><label>{t('move.recoverHash')}<input className="input" value={hash} onChange={(e) => setHash(e.target.value)} /></label><button className="btn btn-secondary" onClick={() => c.recoverHash(hash, r.id)}>{t('move.recover')}</button></div>}
    <button className="btn btn-secondary" onClick={() => void c.poll(r.id)}>{t('move.recheck')}</button>
  </div>;
}

function MoveReviewSheet({ c, review: r, svc }: { c: MoveController; review: MoveReview; svc: AppServicesValue }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => c.closeReview(), [c]);
  useModalDialog(box, heading, close);
  const incoming = r.form.direction === 'in', decimals = incoming ? r.route.evmDecimals : r.route.localDecimals;
  const symbol = symbolOf(svc.net, r.form.asset), fmt = (v: bigint) => `${toDecimalString(v, decimals)} ${symbol}`;
  const native = (v: bigint) => `${toDecimalString(v, incoming ? 18 : 12)} ${incoming ? 'ETH' : 'PDEX'}`;
  const sale = r.sell, chain = svc.net.bridge!.chainName;
  const arrives = `${toDecimalString(r.received, incoming ? r.route.localDecimals : r.route.evmDecimals)} ${symbol}`;
  return <div className="sheet-backdrop"><div className="sheet" role="dialog" aria-modal="true" aria-labelledby="move-review-title" ref={box}>
    <div className="sheet-head"><h2 id="move-review-title" ref={heading} tabIndex={-1}>{t(sale ? 'move.sell.reviewTitle' : r.evm?.approval ? 'move.approvalTitle' : 'move.reviewTitle')}</h2><button className="btn btn-ghost" onClick={close}>{t('wallet.close')}</button></div>
    <p>{t(incoming ? 'move.in' : 'move.out')}</p>
    <dl className="kv">
      {sale ? <>
        <div><dt>{t('move.sell.youSell')}</dt><dd>{toDecimalString(sale.amountIn, svc.net.assets.PDEX.decimals)} {symbolOf(svc.net, 'PDEX')}</dd></div>
        <div><dt>{t('move.sell.arrivesAtLeast', { chain })}</dt><dd>{arrives}</dd></div>
        <div><dt>{t('move.sell.staysAbout')}</dt><dd>{fmt(sale.leftover)}</dd></div>
        <div><dt>{t('move.sell.protection')}</dt><dd>{t('swap.percent', { x: percentText(sale.protectionBps) })}</dd></div>
        <div><dt>{t('move.tokenFee')}</dt><dd>{fmt(r.tokenFee)}</dd></div>
      </> : <>
        <div><dt>{t('move.sendAmount')}</dt><dd>{fmt(r.amount)}</dd></div>
        <div><dt>{t('move.tokenFee')}</dt><dd>{fmt(r.tokenFee)}</dd></div>
        <div><dt>{t('move.totalToken')}</dt><dd>{fmt(r.amount + r.tokenFee)}</dd></div>
      </>}
      <div><dt>{t('move.deliveryFee')}</dt><dd>{native(r.deliveryFee)}</dd></div>
      <div><dt>{t('swap.networkFeeLabel')}</dt><dd>{native(r.networkFee)}</dd></div>
      {!sale && <div><dt>{t('move.receiveAmount')}</dt><dd>{arrives}</dd></div>}
      <div><dt>{t('move.receivingWallet')}</dt><dd className="move-address">{r.recipient}</dd></div>
      {r.pasted ? <div><dt>{t('move.pastedLabel')}</dt><dd><label className="check"><input type="checkbox" checked={s.recipientConfirmed} onChange={(e) => c.confirmRecipient(e.target.checked)} />{incoming ? t('move.confirmAddressCheck') : t('move.confirmEvmAddressCheck', { chain })}</label></dd></div>
        : <div><dt>{t('move.recipientKind')}</dt><dd>{t('move.recipientConnected')}</dd></div>}
      <div><dt>{t('move.blockListLabel')}</dt><dd>{t(r.blockList === 'clear' ? 'move.blockList.clear' : 'move.blockList.notChecked')}</dd></div>
      <div><dt>{t('move.expiryLabel')}</dt><dd>{t('move.expiryValue', { hours: String(r.timeoutSeconds / 3600) })}</dd></div>
    </dl>
    {r.typed !== r.amount && <p className="note">{t('move.roundedFrom', { typed: fmt(r.typed) })}</p>}
    {r.cap !== null && <p className="note">{t('move.capNote', { cap: `${toDecimalString(r.cap, r.route.localDecimals)} ${symbol}` })}</p>}
    <p className="note">{t('move.expiryNote')}</p>
    <p className="note">{t(sale ? 'move.sell.note' : r.evm?.approval ? 'move.approvalNote' : 'move.reviewNote')}</p>
    {r.evm?.approval && r.evm.allowance > 0n && <p>{t('move.resetApproval')}</p>}
    <details><summary>{t('move.details')}</summary><dl className="kv">
      <div><dt>{t('move.contract')}</dt><dd className="move-address">{r.route.contract}</dd></div>
      <div><dt>{t('move.sourceWallet')}</dt><dd className="move-address">{r.sender}</dd></div>
    </dl><code className="move-address">{r.callHex}</code></details>
    {s.error && <p role="alert">{tKey(s.error, { chain, ...s.errorVars })}</p>}
    <button className="btn btn-cta" disabled={s.busy || (r.pasted && !s.recipientConfirmed)} onClick={() => void c.confirm()}>{t(s.busy ? 'move.checking' : sale ? 'move.sell.confirm' : r.evm?.approval ? 'move.approve' : 'move.confirm')}</button>
  </div></div>;
}
