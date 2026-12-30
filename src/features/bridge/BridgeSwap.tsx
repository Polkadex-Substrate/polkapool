import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { moveDirection } from '../status/direction.ts';
import { ChangeReference, RecoveryReferenceForm } from './RecoveryReferenceForm.tsx';
import { t, tKey } from '../../copy/en.ts';
import { RetryLoadButton, ReloadPageButton, AppPartLoadFailed } from '../../ui/reload.tsx';
import { ReceivingAddress } from '../../ui/ReceivingAddress.tsx';
import type { AppServicesValue } from '../../ui/AppServices.tsx';
import { useWalletMenu } from '../../ui/WalletMenu.tsx';
import { useModalDialog } from '../../ui/useModalDialog.ts';
import { Listbox, focusListbox } from '../../ui/Listbox.tsx';
import { toDecimalString } from '../../core/amounts/format.ts';
import { amountText, limitVars, percentText, shortAddress, symbolOf } from '../swap/format.ts';
import type { AssetKey } from '../../config/networks.ts';
import { browserEvent, EvmWalletStore, type EvmWallet, type EvmWindowLike } from '../../wallets/eip6963.ts';
import { detectEnvironment, type EnvWindowLike } from '../../wallets/environment.ts';
import type { MoveController, MoveReview, MoveSnapshot } from './controller.ts';
import { MoveProgress } from './MoveRecords.tsx';
import { windowText } from './windowText.ts';
import { SwapRecoverySaveStatus } from './SwapRecoverySaveStatus.tsx';
import { AddressLine } from './AddressLine.tsx';
import { arrivalSpend, bridgeBudget } from '../../core/bridge/amount.ts';
import type { SwapController } from '../swap/controller.ts';
import { focusFirst, lostFocus } from '../../ui/focusFallback.ts';
import { useFocusMoveAfterReview } from '../../ui/focusHooks.ts';
import { routeLegs, routeMoveOf, swapNeverHappened, swapLegOf, type RouteKind } from './route.ts';
import { connectionCopy } from '../../ui/connectionCopy.ts';
import { ChevronIcon, CloseIcon } from '../../ui/icons.tsx';
import { TokenPicker } from '../../ui/TokenPanel.tsx';

export interface BridgeProps { svc: AppServicesValue | null; localSwap: (routeAllows: () => boolean) => ReactNode; onLocal: () => void; route?: RouteKind | null }
export function BridgeSwap({ svc, localSwap, onLocal, route = null }: BridgeProps) {
  if (svc?.hashLoadFailed && !svc.hash) return <AppPartLoadFailed title={t('move.title')} onRetry={svc.retryHash} />;
  if (svc?.moveLoadFailed && !svc.move) return <section className="card"><h1 className="card-title">{t('move.title')}</h1><p className="issue issue-block" role="alert">{t('move.loadFailed')}</p><div className="row"><RetryLoadButton onRetry={svc.loadMove} /><ReloadPageButton /></div></section>;
  // No swap controller means no connection yet; no Move controller (with a connection) means its chunk is still loading (M10 review L1).
  if (!svc?.move || !svc.swap) return <section className="card"><h1 className="card-title">{t('move.title')}</h1><p role="status">{t(svc?.swap ? 'move.loading' : connectionCopy(svc?.conn).card)}</p></section>;
  return <BridgeWorkspace svc={svc} c={svc.move} swap={svc.swap} localSwap={localSwap} onLocal={onLocal} route={route} />;
}

function RecipientChoice({ value, clear, children }: { value: string; clear: () => void; children: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const expanded = editing || Boolean(value);
  const id = useId();
  return <div className="move-wide recipient-choice">
    <button className="btn btn-ghost" type="button" aria-expanded={expanded} aria-controls={id}
      onClick={() => {
        if (value) clear();
        setEditing(!expanded);
      }}>
      {t(value ? 'move.clearAddress' : 'move.otherAddress')} <ChevronIcon className="chev" />
    </button>
    <div hidden={!expanded} id={id}>{children}</div>
  </div>;
}

function estimateProblem(error: unknown): string {
  switch (error instanceof Error && error.message) {
    case 'move.balance': return t('move.estimateBalance');
    case 'move.capExceeded': return t('move.estimateCap');
    case 'move.roundsToZero':
    case 'move.precision':
    case 'move.amountInvalid': return t('move.estimateAmount');
    case 'move.pastedInvalid':
    case 'move.evmAddress': return t('move.estimateAddress');
    default: return t('move.estimateFailed');
  }
}

// Snapshot identity invalidates a quote on the very first render after a
// form, account or runtime change. Never reuse a preview for approval.
function useDirectEstimate(c: MoveController, snapshot: MoveSnapshot | null) {
  const [result, setResult] = useState<{ snapshot: MoveSnapshot; quote: MoveReview | string }>();
  useEffect(() => {
    setResult(undefined);
    if (!snapshot) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const quote = await c.readQuote().catch(estimateProblem);
      if (!active) return;
      setResult({ snapshot, quote });
      timer = setTimeout(() => {
        setResult(undefined);
        timer = setTimeout(read, 400);
      }, 30_000);
    };
    timer = setTimeout(read, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [c, snapshot]);
  return result?.snapshot === snapshot ? result.quote : undefined;
}

function estimateText(r: MoveReview, net: AppServicesValue['net']) {
  const incoming = r.form.direction === 'in';
  const symbol = symbolOf(net, r.form.asset);
  const currency = incoming ? net.bridge!.nativeCurrency : { symbol: symbolOf(net, 'PDEX'), decimals: net.assets.PDEX.decimals };
  const native = (n: bigint) => toDecimalString(n, currency.decimals);
  const same = !incoming && r.form.asset === 'PDEX';
  const token = toDecimalString(r.tokenFee, incoming ? r.route.evmDecimals : r.route.localDecimals);
  const gas = bridgeBudget(r.amount, r.tokenFee, 0n, r.networkFee, false).native;
  const permission = !!r.evm?.approval;
  const reset = permission && r.evm!.allowance > 0n;
  const total = permission ? gas : gas + r.deliveryFee + (same ? r.tokenFee : 0n);
  const prefix = !permission && !same && r.tokenFee ? token + ' ' + symbol + ' + ' : '';
  return {
    label: t(reset ? 'move.estimateReset' : permission ? 'move.estimatePermission' : 'move.estimateFees'),
    note: reset ? t('move.estimateNew') : permission ? t('move.estimateAfter') : null,
    minimum: toDecimalString(r.received, incoming ? r.route.localDecimals : r.route.evmDecimals) + ' ' + symbol,
    total: prefix + native(total) + ' ' + currency.symbol, permission,
    token, delivery: native(r.deliveryFee), gas: native(gas),
  };
}

function MoveCosts({ svc, incoming, asset, spend, staged, sale, unchecked, empty, estimate, reason, children }: {
  estimate: ReturnType<typeof estimateText> | undefined; reason: string | null;
  empty: boolean; children: ReactNode;
  svc: AppServicesValue; incoming: boolean; asset: AssetKey; spend: AssetKey; staged: boolean; sale: boolean; unchecked: boolean;
}) {
  const { net } = svc;
  const bridge = net.bridge!;
  const native = incoming ? bridge.nativeCurrency.symbol : symbolOf(net, 'PDEX');
  const fee = (label: string, unit: string, value?: string) => <div>
    <dt>{t('move.feeUnit', { fee: label, unit })}</dt><dd>{value ?? t('value.unknown')}</dd>
  </div>;
  return <div className="move-wide quote-summary">
    <div className="row">
      <strong>{estimate?.label ?? t('move.totalFees')}</strong>
      <span>{estimate ? estimate.total : t(unchecked || reason ? 'value.unknown' : empty ? 'move.noEstimate' : 'move.feesAtReview')}</span>
    </div>
    {reason && <p className="muted small">{reason}</p>}
    <p className="muted small">{t(incoming ? 'move.etaIn' : 'move.etaOut')}</p>
    <details className="details-row move-details">
      <summary>{t('move.more')}{(staged || sale) && <span>{t('move.swapFirst', { asset: symbolOf(net, spend) })}</span>} <ChevronIcon className="chev" /></summary>
      <p>{t(incoming ? 'move.waitIn' : 'move.waitOut')}</p>
      {!unchecked && <>
        {staged && <>
          <h2>{t('move.stepSwap')}</h2>
          <dl className="kv quote-essentials">
            {fee(t('swap.poolFeeLabel'), symbolOf(net, spend))}
            {fee(t('swap.networkFeeLabel'), native)}
          </dl>
          <h2>{t('move.reviewTitle')}</h2>
        </>}
        <dl className="kv quote-essentials">
          {sale && fee(t('swap.poolFeeLabel'), symbolOf(net, spend))}
          {fee(t('move.tokenFee'), symbolOf(net, asset), estimate?.token)}
          {fee(t('move.deliveryFee'), native, estimate?.delivery)}
          {fee(t('wallet.gas'), native, estimate?.permission ? undefined : estimate?.gas)}
        </dl>
        <p className="muted small">{t(sale ? 'move.checkSale' : staged ? 'move.checkAfterSwap' : 'move.checkReceipt')}</p>
      </>}
      {bridge.timeoutSeconds === 0 ? <p className="note note-warn">{t('move.expiryNoteNone')}</p> : <>
        <p>{t('move.expiryLabel')} {windowText(bridge.timeoutSeconds)}</p>
        <p className="note">{t('move.expiryNote')}</p>
      </>}
      {children}
    </details>
  </div>;
}

function BridgeWorkspace({ svc, c, swap, localSwap, onLocal, route }: { svc: AppServicesValue; c: MoveController; swap: SwapController; localSwap: BridgeProps['localSwap']; onLocal: () => void; route: RouteKind | null }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  useEffect(() => { c.startRoute(route); }, [c, route]);
  const local = useSyncExternalStore(swap.subscribe, swap.getSnapshot, swap.getSnapshot);
  const menu = useWalletMenu();
  const { setOnMove } = menu;
  useEffect(() => {
    setOnMove(true);
    return () => setOnMove(false);
  }, [setOnMove]);
  const { stage, outAsset, swapFirst } = s.workspace;
  const setStage = (stage: typeof s.workspace.stage) => c.setWorkspace({ stage });
  const setOutAsset = (outAsset: AssetKey | null) => c.setWorkspace({ outAsset });
  const setSwapFirst = (swapFirst: boolean) => c.setWorkspace({ swapFirst });
  const [checking, setChecking] = useState(false);
  useFocusMoveAfterReview(!!s.review, s.record?.id ?? null);
  // A pending quote disables the fieldset. Chromium blurs its input before the
  // dialog mounts, so the normal modal cleanup can only restore focus to body.
  const reviewOpener = useRef<HTMLElement | null>(null);
  const dismissed = useRef(false);
  const closeReview = useCallback(() => {
    dismissed.current = true;
    c.closeReview();
  }, [c]);
  useEffect(() => {
    if (!s.review && !s.busy && dismissed.current) {
      dismissed.current = false;
      if (lostFocus()) focusFirst([reviewOpener.current]);
    }
  }, [s.review, s.busy]);
  // Only the arrival button hands focus to Swap. Restoring the same stage must not take focus.
  const focusSwap = useRef(false);
  useEffect(() => {
    if (!focusSwap.current) return;
    focusSwap.current = false;
    if (!lostFocus()) return;
    const title = document.querySelector<HTMLElement>('h2#swap-title');
    title?.focus({ preventScroll: true });
    title?.scrollIntoView({ block: 'center' });
  }, [stage]);
  // A staged swap's reference was just saved: "Check this swap" is the next action (UI-11 item 4b).
  const checkSwap = useRef<HTMLButtonElement>(null);
  // The button is enabled only once the check that follows the save ends, which can be much later: by then
  // the person may be using another control, and focus is never pulled from a control in use (5b).
  const swapSaving = useRef<{ hash: string | null; from: Element | null } | null>(null);
  useEffect(() => {
    const plan = swapSaving.current;
    if (!plan || s.checkpoint?.hash === plan.hash) return;
    const at = document.activeElement;
    if (at && at !== document.body && at !== plan.from && at.isConnected) swapSaving.current = null;
    else if (focusFirst([checkSwap.current])) swapSaving.current = null;
  });
  const recoverSwap = async (hash: string): Promise<string | null> => {
    swapSaving.current = { hash: s.checkpoint?.hash ?? null, from: document.activeElement };
    const answer = await c.recoverSwapHash(hash);
    if (answer) swapSaving.current = null;
    return answer;
  };
  const names = { chain: svc.net.bridge!.chainName, network: svc.net.label }; // this screen exists only with a bridge configuration
  const { chain } = names;
  const routeNames = { ...names, local: symbolOf(svc.net, 'PDEX'), remote: symbolOf(svc.net, 'USDT') };
  const opposite = (asset: AssetKey) => asset === 'PDEX' ? 'USDT' : 'PDEX';
  const other = opposite(s.form.asset);
  const { direction, asset } = s.form;
  const incoming = direction === 'in', mixed = !incoming && swapFirst;
  const spend = mixed ? other : asset;
  // Only outgoing transfers need the local signer. Recheck on activation as well as render.
  const canTransfer = (next: typeof direction) => c.allows(next) && (next === 'in' || svc.session!.capabilities().signing.ok);
  const canChoose = (next: typeof direction, first: boolean) => canTransfer(next) && (!first || c.allowsRoute(next));
  const inOpen = canTransfer('in'), outOpen = canTransfer('out'), swapOpen = c.allowsRoute('out');
  const closedReason = (feature: 'moveIn' | 'moveOut') => {
    const view = moveDirection(svc.net, svc, feature);
    // The status switch may be open while local approvals are unavailable.
    return view.kind === 'open' ? t('move.noSigning') : tKey(view.whyKey, {}, 'status.noMessage');
  };
  const whyIn = !inOpen && closedReason('moveIn');
  const whyOut = !outOpen && closedReason('moveOut');
  const directionId = useId(), closedId = useId(), linkedId = useId(), swapId = useId();
  const directionOpen = incoming ? inOpen : outOpen;
  const blocked = !route && (!directionOpen || (mixed && !swapOpen));
  const tokenHint = !directionOpen ? closedId : blocked ? swapId : linkedId;
  const choose = (next: typeof direction, token: AssetKey, first: boolean) => {
    if (!canChoose(next, first)) { c.clearError(); return; }
    c.setForm({ direction: next, asset: token, text: '' }, first);
  };
  const tokens = <>
    <option value="PDEX">{symbolOf(svc.net, 'PDEX')}</option><option value="USDT">{symbolOf(svc.net, 'USDT')}</option>
  </>;
  const pending = c.pending();
  const routeMove = route && route === s.workspace.route ? routeMoveOf(route, s.record, pending, s.routeSince) : null;
  // A previous arrival can still be resumed in Other Networks. Only show it in Buy if the tracker counts it.
  const r = route === 'buy' && s.record?.form.direction === 'in' && s.record.state === 'delivered' && routeMove === null
    ? null : s.record;
  const journeyTx = local.tx?.staged ? local.tx : null;
  const restoring = s.checkpoint !== null && journeyTx?.record.id !== s.checkpoint.id;
  const proceeds = restoring
    ? s.checkpoint?.account === s.account && s.recovered !== null ? { asset: s.checkpoint.to, amount: s.recovered, account: s.checkpoint.account } : null
    : journeyTx?.state.name === 'finalized' && journeyTx.result?.kind === 'amounts' && journeyTx.to === outAsset && journeyTx.record.account === s.account
      ? { asset: journeyTx.to, amount: journeyTx.result.received, account: journeyTx.record.account } : null;
  const prefillSwap = (asset: AssetKey, amount: string) => {
    if (local.tx && local.tx.state.name !== 'finalized' && !['failed', 'rejected', 'invalid', 'dropped'].includes(local.tx.state.name)) {
      c.setError('move.swapPending'); return false;
    }
    swap.resetTx();
    if (swap.getSnapshot().form.from !== asset) swap.flip();
    swap.setKind('exactIn'); swap.setText(amount); return true;
  };
  const beginSwap = (asset: AssetKey, amount: string) => {
    if (!c.allowsRoute(s.form.direction)) { c.setError('move.paused'); return false; }
    return prefillSwap(asset, amount);
  };
  // "Swap it back" after a one-approval sale: a normal swap on Polkadex, prefilled and reviewed there.
  const swapBack = (leftover: bigint) => {
    const usdt = svc.net.assets.USDT!;
    const spend = arrivalSpend(leftover, 'USDT', local.balances, usdt.minBalance, local.fee, svc.net.limits.feeBufferBps);
    if (spend <= 0n) { c.setError('move.smallProceeds'); return; }
    if (prefillSwap('USDT', toDecimalString(spend, usdt.decimals))) onLocal();
  };
  const sellMode = c.sellMode();
  // The primary opens a review (and is the form's submit) except where it starts the staged swap first (UI-22 5.2).
  const reviewable = !pending && !(swapFirst && s.form.direction === 'out' && !sellMode);
  // The exact leftover of this account's one-approval sale, once read from the events.
  const leftover = r?.sell?.leftover && r.sender === s.account && BigInt(r.sell.leftover) !== 0n ? BigInt(r.sell.leftover) : null;
  // A completed swap can be transferred directly. Only a guided Sell still needs the whole route.
  const proceedsId = useId();
  const proceedsStop = !outOpen ? 'route.blocked.move' : route === 'sell' && !swapOpen ? 'route.blocked.route' : null;
  const proceedsNote = proceedsStop && <p id={proceedsId} className="note">{t(proceedsStop)}</p>;
  const canContinueOut = () => canChoose('out', route === 'sell');
  // A slow lookup can finish after switching to Buy or back to a local
  // swap. Neither its prefill nor its error belongs to that new form.
  const lookup = useRef(0);
  useLayoutEffect(() => {
    setChecking(false);
    return () => { lookup.current++; };
  }, [c, route, s.workspace, s.form, proceedsStop, s.busy]);
  const startOut = async () => {
    const request = ++lookup.current;
    setChecking(true); c.clearError();
    try {
      await c.checkRoute(s.form.asset, true);
      if (request !== lookup.current) return;
      if (c.getSnapshot().account !== s.account) throw new Error('move.accountChanged');
      if (beginSwap(other, s.form.text)) { setOutAsset(s.form.asset); setStage('localOut'); }
    } catch (e) { if (request === lookup.current) c.failRoute(e); }
    finally { if (request === lookup.current) setChecking(false); }
  };
  const continueOut = async (proceeds: { asset: AssetKey; amount: bigint; account: string }) => {
    const request = ++lookup.current;
    if (!canContinueOut()) { c.clearError(); return; }
    const tx = swap.getSnapshot().tx;
    setChecking(true); c.clearError();
    try {
      const route = await c.checkRoute(proceeds.asset);
      if (request !== lookup.current) return;
      if (c.getSnapshot().account !== proceeds.account || swap.getSnapshot().tx !== tx || c.getSnapshot().checkpoint !== s.checkpoint) throw new Error('move.accountChanged');
      if (!canContinueOut() || c.getSnapshot().recovered !== s.recovered) return;
      const fee = route.collector === s.account ? 0n : route.tokenFee;
      const keep = proceeds.asset === 'USDT' ? svc.net.assets.USDT!.minBalance : 0n;
      const amount = proceeds.amount - fee - keep;
      if (amount <= 0n) throw new Error('move.smallProceeds');
      c.setForm({ direction: 'out', asset: proceeds.asset, text: toDecimalString(amount, route.localDecimals) });
      setSwapFirst(false); setStage('move');
    } catch (e) { if (request === lookup.current) c.failRoute(e); }
    finally { if (request === lookup.current) setChecking(false); }
  };
  // EIP-6963 discovery runs only while this screen is open (FR-W2).
  const factories = svc.factories;
  const store = useMemo(() => new EvmWalletStore({ win: () => factories.win as unknown as EvmWindowLike | null, makeEvent: factories.makeEvent ?? browserEvent }), [factories]);
  useEffect(() => { store.start(); return () => store.stop(); }, [store]);
  const evmWallets = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [picking, setPicking] = useState<false | 'primary' | 'wallet'>(false);
  const phone = detectEnvironment(factories.win as unknown as EnvWindowLike | null).mobile;
  const evmName = (w: EvmWallet) => w.name || t('move.browserWallet');
  const pickerCheck = useRef<(() => boolean) | undefined>(undefined);
  const connectWith = (w: EvmWallet | null) => {
    setPicking(false);
    if (pickerCheck.current && !pickerCheck.current()) return;
    c.clearError();
    void c.connect(w?.provider ?? null, w ? evmName(w) : '');
  };
  // Wallets answer the request a moment later; reading the snapshot on the next tick lets the
  // announcers win over the legacy window.ethereum entry that is shown until they do.
  const discoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (discoveryTimer.current !== null) clearTimeout(discoveryTimer.current);
    discoveryTimer.current = null;
  }, [store]);
  const connectPolkadex = (trigger: HTMLButtonElement, current?: () => boolean) => {
    c.clearError();
    const allowed = c.walletCheck();
    menu.setOpen(true, trigger, () => {
      if (current && !current()) return false;
      if (pending || allowed()) return true;
      c.setError('move.paused');
      return false;
    });
  };
  const connectEvm = (trigger: HTMLButtonElement, current?: () => boolean) => {
    if (discoveryTimer.current !== null) return;
    connectTrigger.current = trigger;
    pickerCheck.current = current;
    c.clearError();
    store.request();
    discoveryTimer.current = setTimeout(() => {
      discoveryTimer.current = null;
      if (current && !current()) return;
      const list = store.getSnapshot();
      if (list.length > 1) { setPicking(trigger === primary.current ? 'primary' : 'wallet'); return; }
      connectWith(list[0] ?? null);
    }, 0);
  };
  const pickerBox = useRef<HTMLDivElement>(null);
  const connectTrigger = useRef<HTMLButtonElement | null>(null), pickerId = useId();
  const dismissPicker = () => { setPicking(false); connectTrigger.current?.focus(); };
  useEffect(() => { if (picking) focusListbox(pickerBox.current!); }, [picking]);
  useEffect(() => {
    if (!picking) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !pickerBox.current?.contains(target) && (target === primary.current || !connectTrigger.current?.contains(target))) setPicking(false);
    };
    // Non-modal: preserve focus at the user's destination rather than returning it.
    document.addEventListener('focusin', outside);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('focusin', outside);
      document.removeEventListener('pointerdown', outside);
    };
  }, [picking]);
  const canContinueSwap = r?.state === 'delivered' && !r.swapCompleted && r.form.direction === 'in' && s.form.direction === 'in' && s.checkpoint?.sourceMoveId !== r.id;
  const continuationPaused = canContinueSwap && !c.allowsRoute('in');
  const continuationId = useId();
  const amountId = useId();
  const needsAmount = reviewable && !route && !blocked && !s.form.text.trim();
  const primary = useRef<HTMLButtonElement>(null);
  const needLocal = !s.account && (!incoming || !s.pastedRecipient.trim());
  const needEthereum = !s.evmAccount && (incoming || !s.form.recipient);
  const walletAction = !route && !mixed && !blocked && !needsAmount
    ? needLocal ? incoming ? 'move.receivePolkadex' : 'move.sendPolkadex'
      : needEthereum ? incoming ? 'move.sendEthereum' : 'move.receiveEthereum' : null
    : null;
  const direct = !route && stage === 'move' && !mixed && !blocked && !needsAmount && !pending && !s.busy && !s.review && !s.error;
  const quote = useDirectEstimate(c, direct && !walletAction ? s : null);
  const estimate = typeof quote === 'object' ? estimateText(quote, svc.net) : undefined;
  const reason = !direct ? null : walletAction ? t('move.estimateWallet')
    : quote === undefined ? t('move.estimateWait') : typeof quote === 'string' ? quote
    : estimate!.note;
  const openWallet = async () => {
    const request = ++lookup.current;
    const valid = c.directWalletCheck();
    const current = () => request === lookup.current && valid() && canTransfer(direction);
    setChecking(true); c.clearError();
    try {
      await c.checkDirectWallet();
      if (!current()) return;
      if (needLocal) connectPolkadex(primary.current!, current);
      else connectEvm(primary.current!, current);
    } catch (e) { if (current()) c.failRoute(e); }
    finally { if (request === lookup.current) setChecking(false); }
  };
  const amount = <label>{t('move.amount', { asset: symbolOf(svc.net, spend) })}
    <input className="input" inputMode="decimal" autoComplete="off" aria-describedby={needsAmount ? amountId : undefined} placeholder="0.00" value={s.form.text} onChange={(e) => c.setForm({ text: e.target.value })} />
  </label>;
  const actionError = s.error && !s.review && <>
    <p key={s.errorSeq} className="issue issue-block" role="alert">{tKey(s.error, { ...names, ...s.errorVars }, 'move.unavailable')}</p>
    {s.error === 'move.noEvmWallet' && phone && <p className="small">{t('move.noEvmWalletPhone')}</p>}
  </>;
  const inlineWallets = !route && !pending && !checking;
  const compact = !route && stage === 'move' && !pending && !s.review;
  const linked = <p id={linkedId} className="move-wide note">{t('move.linked')}</p>;
  const chainPrompt = s.form.direction === 'in' && !s.evmAccount && chain && <p className="small muted">{t('move.chainPrompt', { chain })}</p>;
  const polkadexWallet = <div className="move-wallet-choice">
    {s.account && <span className="move-wallet-state">{t('move.polkadexLinked')}</span>}
    <button type="button" className="btn btn-secondary" disabled={!svc.approvalsAllowed || s.busy} onClick={e => connectPolkadex(e.currentTarget)}>{t(s.account ? 'wallet.connectWallet' : 'move.connectPolkadex')}</button>
  </div>;
  // Keep keyboard travel adjacent to whichever control opened the list.
  const picker = picking && <div role="group" aria-label={t('move.chooseEthereum')} ref={pickerBox} id={pickerId} onKeyDown={(e) => {
      if (!e.nativeEvent.isComposing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissPicker(); }
    }}>
      <p className="small">{t('move.chooseEthereum')}</p>
      <Listbox label={t('move.chooseEthereum')} className="evm-picker">{evmWallets.map((w) => <li key={w.id} role="presentation">
        <button type="button" role="option" aria-selected={false} className="option" onClick={() => connectWith(w)}>
          {w.icon ? <img className="evm-icon" src={w.icon} alt="" /> : <span className="evm-icon" aria-hidden="true" />}<span>{evmName(w)}</span>
        </button></li>)}</Listbox>
      <button type="button" className="btn btn-ghost btn-sm" onClick={dismissPicker}>{t('wallet.close')}</button>
    </div>;
  const ethereumWallet = <div className="move-wallet-choice">
    {s.evmAccount && <span className="move-wallet-state">{t('move.ethereumLinked')}</span>}
    <button type="button" className="btn btn-secondary" disabled={!svc.approvalsAllowed || s.busy} aria-expanded={picking === 'wallet'} aria-controls={picking === 'wallet' ? pickerId : undefined} onClick={e => connectEvm(e.currentTarget)}>{t(s.evmAccount ? 'wallet.connectWallet' : 'move.connectEthereum')}</button>
    {picking === 'wallet' && picker}
    {s.evmAccount && <button type="button" className="btn btn-ghost" disabled={s.busy} onClick={() => c.disconnectEvm()}>{t('move.disconnectEthereum')}</button>}
  </div>;
  const recipient = s.form.direction === 'in' ? !s.account && <>
    <p className="small muted">{t('move.pasteHint')}</p>
    <label>{t('move.pasteRecipient')}<input className="input" spellCheck={false} autoComplete="off" placeholder="es" value={s.pastedRecipient} onChange={(e) => c.setPastedRecipient(e.target.value)} /></label>
  </> : <label>{t('move.recipient', names)}<input className="input" spellCheck={false} autoComplete="off" placeholder={s.evmAccount ?? '0x'} value={s.form.recipient} onChange={(e) => c.setForm({ recipient: e.target.value.trim() })} /></label>;
  const swapOption = !incoming && (
    <label className="check"><input type="checkbox" checked={swapFirst} disabled={!outOpen || (!swapOpen && !swapFirst)}
      aria-describedby={swapOpen ? undefined : swapId} onChange={(e) => choose(direction, asset, e.target.checked)} />
      {t('move.swapFirst', { asset: symbolOf(svc.net, other) })}</label>
  );
  const swapLeg = swapLegOf({ checkpointId: s.checkpoint?.id ?? null, txId: journeyTx?.record.id ?? null, txState: journeyTx?.state.name ?? null, checkpointFailed: s.checkpointFailed, recovered: s.recovered !== null });
  // Once the swap of a Buy is done, the form under it starts a new Buy and needs the whole explanation again.
  const buyArrived = stage === 'localIn' || (route === 'buy' && routeMove === 'delivered' && swapLeg !== 'done');
  const freshSwap = stage === 'localIn' && !restoring && (!journeyTx || swapNeverHappened(journeyTx.state.name)) && c.allowsRoute('in');
  const guidance = <>
      {!buyArrived && <p className="muted move-intro">{route ? t(route === 'buy' ? 'route.buyIntro' : 'route.sellIntro', routeNames) : t('move.intro')}</p>}
      {route ? <ol className="move-steps route-tracker" aria-label={t('route.tracker')}>
        {routeLegs({ route, oneApproval: sellMode, move: routeMove,
          swap: swapLeg })
          .map((leg) => <li key={leg.key} aria-current={leg.state === 'active' ? 'step' : undefined}>{t(`route.leg.${leg.key}`, routeNames)}{' '}<span className={`route-leg route-leg-${leg.state}`}>{t(`route.state.${leg.state}`)}</span></li>)}
      </ol> : <ol className="move-steps" aria-label={t('move.steps')}>
        {sellMode ? <li>{t('move.stepSellOne')}</li> : <>
          {s.form.direction === 'out' && (swapFirst || stage === 'localOut') && <li>{t('move.stepSwap')}</li>}
          <li>{t(s.form.direction === 'in' ? 'move.stepIn' : 'move.stepOut', names)}</li>
        </>}
        <li>{t('move.stepDelivery')}</li>
        {stage === 'localIn' && <li>{t('move.stepSwap')}</li>}
      </ol>}
      {!buyArrived && <p className="note">{t(route === 'buy' ? 'route.buyRecovery' : sellMode ? 'move.sell.note' : 'move.separate', { token: routeNames.remote })}</p>}
  </>;
  return <>
    <section className="card move-card" aria-labelledby="move-title">
      <h1 id="move-title" className="card-title">{t(route === 'buy' ? 'route.buy' : route === 'sell' ? 'route.sell' : 'move.title', routeNames)}</h1>
      {!compact && guidance}
      {stage === 'move' && <>
        <form noValidate onSubmit={(e) => {
          e.preventDefault();
          if (pending || s.busy || checking || !svc.approvalsAllowed) return;
          // Re-render the current availability notes if the switch changed since the last render.
          if (!route && !canChoose(direction, mixed)) { c.clearError(); return; }
          if (needsAmount) return;
          if (walletAction) { void openWallet(); return; }
          if (reviewable) reviewOpener.current = e.currentTarget.querySelector<HTMLElement>(':focus');
          void (reviewable ? c.review() : startOut());
        }}>
        <fieldset disabled={pending || s.busy || checking} className="move-fields">
          {!route && <>
            <div className="move-wide move-direction">
              <label htmlFor={directionId}>{t('move.direction')}</label>
              <div>
                <select id={directionId} value={direction} aria-describedby={inOpen && outOpen ? undefined : closedId}
                  onChange={(e) => choose(e.target.value as typeof direction, asset, false)}>
                  <option value="in" disabled={!inOpen}>{t('move.in', names)}</option>
                  <option value="out" disabled={!outOpen}>{t('move.out', names)}</option>
                </select>
                <span className="input move-direction-value" aria-hidden="true">
                  {t(incoming ? 'move.in' : 'move.out', names)}<ChevronIcon className="chev" />
                </span>
              </div>
            </div>
            {(whyIn || whyOut) && <p className="move-wide note" id={closedId}>
              {whyIn === whyOut ? <>{t('move.bothClosed')} {whyIn}</> : [
                whyIn && t('move.closed', { direction: t('move.in', names) }) + ' ' + whyIn,
                whyOut && t('move.closed', { direction: t('move.out', names) }) + ' ' + whyOut,
              ].filter(Boolean).join(' ')}{' '}
              <Link className="link" to="/help?topic=move-closed">{t('move.helpLink')}</Link>
            </p>}
            {inlineWallets && <div className="move-wide move-wallets">
              {incoming ? ethereumWallet : polkadexWallet}
              {incoming ? polkadexWallet : ethereumWallet}
            </div>}
            <div className="token-panel">
              <div className="move-token-field"><span>{t('move.from', { network: incoming ? chain : names.network })}</span>
                <TokenPicker asset={spend} net={svc.net} label={t('move.from', { network: incoming ? chain : names.network })} ariaLabel={`${symbolOf(svc.net, spend)} ${svc.net.label}, ${t('move.from', { network: incoming ? chain : names.network })}`} describedBy={tokenHint} disabled={blocked}
                  onChange={(from) => choose(direction, mixed ? opposite(from) : from, mixed)} />
                {/* Keep the native control for form semantics and existing keyboard flows; the picker above is the visual control. */}
                <select className="input move-token-select" aria-label={t('move.from', { network: incoming ? chain : names.network })} aria-describedby={tokenHint} value={spend} disabled={blocked} onChange={(e) => {
                  const from = e.target.value as AssetKey;
                  choose(direction, mixed ? opposite(from) : from, mixed);
                }}>{tokens}</select>
              </div>
              {amount}
            </div>
            <div className="token-panel">
              <div className="move-token-field"><span>{t('move.to', { network: incoming ? names.network : chain })}</span>
                <TokenPicker asset={asset} net={svc.net} label={t('move.to', { network: incoming ? names.network : chain })} ariaLabel={`${symbolOf(svc.net, asset)} ${svc.net.label}, ${t('move.to', { network: incoming ? names.network : chain })}`} describedBy={tokenHint} disabled={blocked}
                  onChange={(next) => choose(direction, next, mixed)} />
                <select className="input move-token-select" aria-label={t('move.to', { network: incoming ? names.network : chain })} aria-describedby={tokenHint} value={asset} disabled={blocked}
                  onChange={(e) => choose(direction, e.target.value as AssetKey, mixed)}>{tokens}</select>
              </div>
              <label>{t(estimate ? 'move.estimateMinimum' : 'move.receiveAmount')}<output className="muted">{estimate?.minimum ?? t('value.unknown')}</output></label>
            </div>
            {!compact && linked}
            {!compact && swapOption}
            {!incoming && !swapOpen && <p id={swapId} className="move-wide note">{t('route.blocked.route')}</p>}
          </>}
          {route && amount}
          {route ? recipient : recipient && <RecipientChoice key={direction}
            value={incoming ? s.pastedRecipient : s.form.recipient}
            clear={() => incoming ? c.setPastedRecipient('') : c.setForm({ recipient: '' })}>
            {recipient}
          </RecipientChoice>}
          {!route && !pending && !s.review && <MoveCosts estimate={estimate} reason={reason} svc={svc} incoming={incoming} asset={asset} spend={spend}
            staged={mixed && !sellMode} sale={sellMode} unchecked={s.error === 'move.routeUnchecked'} empty={!s.form.text.trim()}>
            {swapOption}
            {linked}
            {guidance}
            {chainPrompt}
          </MoveCosts>}
        </fieldset>
        {!inlineWallets && <div className="move-wallets">{polkadexWallet}{ethereumWallet}</div>}
        {!compact && chainPrompt}
        {s.evmWrongChain && <button type="button" className="btn btn-secondary" disabled={s.busy} onClick={() => void c.switchEvmChain()}>{t('move.switchChain', { chain })}</button>}
        {s.form.direction === 'in' && s.account && <ReceivingAddress address={s.account} />}
        {s.evmAccount && <p className="small move-address">{t('move.ethereumWallet', names)} <code>{s.evmAccount}</code></p>}
        {picking === 'primary' && picker}
        {!pending && <button type="submit" className={canContinueSwap && !continuationPaused && r.recipient === s.account ? 'btn btn-secondary' : 'btn btn-cta'} disabled={blocked || needsAmount || s.busy || checking || !svc.approvalsAllowed}
          ref={primary} aria-expanded={walletAction && !needLocal ? picking === 'primary' : undefined}
          aria-controls={walletAction && !needLocal && picking === 'primary' ? pickerId : undefined}
          aria-describedby={blocked ? tokenHint : needsAmount ? amountId : undefined}>
          {t(s.walletPending ? 'move.walletWait'
            : s.busy || checking ? 'move.checking'
            : walletAction ?? (sellMode ? 'move.sell.review' : swapFirst && s.form.direction === 'out' ? 'move.startSwap' : 'move.review'))}</button>}
        {!pending && needsAmount && <p id={amountId} className="sr-only">{t('move.enterAmount')}</p>}
        {actionError}
        </form>
        {r && <MoveProgress svc={svc} c={c} />}
        {leftover !== null && <div className="move-leftover">
          {proceedsNote}
          <button type="button" className="btn btn-secondary" disabled={pending || s.busy || checking || !!proceedsStop}
            aria-describedby={proceedsStop ? proceedsId : undefined} onClick={() => void continueOut({ asset: 'USDT', amount: leftover, account: r!.sender })}>{t('move.sell.moveToo')}</button>
          <button type="button" className="btn btn-secondary" disabled={s.busy || checking} onClick={() => swapBack(leftover)}>{t('move.sell.swapBack')}</button>
          {pending && <p className="small muted">{t('move.sell.moveTooLater')}</p>}
        </div>}
        {continuationPaused && <p id={continuationId} className="note">{t('route.blocked.route')}</p>}
        {canContinueSwap && <button type="button" className="btn btn-cta" disabled={continuationPaused || r.recipient !== s.account || s.busy}
          aria-describedby={continuationPaused ? continuationId : undefined} onClick={() => {
          // Only what the arrival can spend: the wallet minimum and the fee reserve stay.
          const spend = arrivalSpend(BigInt(r.received), r.form.asset, local.balances, svc.net.assets[r.form.asset]!.minBalance, local.fee, svc.net.limits.feeBufferBps);
          c.clearError();
          if (spend <= 0n) { c.setError('move.smallProceeds'); return; }
          if (beginSwap(r.form.asset, toDecimalString(spend, r.route.localDecimals))) {
            focusSwap.current = true;
            setStage('localIn');
          }
        }}>{t('move.continueSwap')}</button>}
      </>}
      {stage !== 'move' && <>
        {stage === 'localOut' && <p>{t('move.swapThenMove')}</p>}
        {freshSwap && <>
          <p>{t('move.arrivedForSwap')}</p>
          <p className="small">{t('route.buyApproval')}</p>
        </>}
        <button type="button" className="btn btn-secondary" onClick={() => { c.clearError(); setStage('move'); }}>{t('move.back')}</button>
        {restoring && s.checkpoint?.account && s.checkpoint.account !== s.account && <p className="note">{t('move.recovery.otherAccount', { address: shortAddress(s.checkpoint.account) })}</p>}
        {restoring && <><p>{t('move.restoreSwap')}</p><button type="button" ref={checkSwap} className="btn btn-secondary" disabled={s.busy || !s.checkpoint?.hash || s.checkpoint.account !== s.account} onClick={() => void c.checkPreviousSwap()}>{t('move.checkSwap')}</button></>}
        {restoring && s.checkpointFailed && <button type="button" className="btn btn-secondary" disabled={s.busy || s.checkpoint?.account !== s.account} onClick={() => c.retryFailedSwap()}>{t('move.retrySwap')}</button>}
        {/* Audit UI-1: a swap with no reference holds nothing to check; it can be set aside, the reference form stays the other way out. */}
        {restoring && !s.checkpoint?.hash && <><p className="muted">{t('move.neverSentNote')}</p>
          <button type="button" className="btn btn-secondary" disabled={s.busy || s.checkpoint?.account !== s.account} onClick={() => c.discardUnsentSwap()}>{t('move.neverSent')}</button></>}
        {restoring && !s.checkpoint?.hash && <RecoveryReferenceForm key={`${svc.net.id}:${s.checkpoint?.account}:${s.checkpoint?.id}`} onRecover={recoverSwap} disabled={s.busy || s.checkpoint?.account !== s.account} />}
        {/* A typed-in swap reference can be changed until the swap result is known (audit UI-2). */}
        {restoring && s.checkpoint?.hash && s.checkpoint.entered && s.recovered === null && !s.checkpointFailed && <ChangeReference key={`${svc.net.id}:${s.checkpoint.account}:${s.checkpoint.id}:${s.checkpoint.hash}`} onRecover={recoverSwap} disabled={s.busy || s.checkpoint.account !== s.account} />}
        {stage === 'localOut' && <>
          {proceedsNote}
          <button type="button" className="btn btn-cta" disabled={checking || !proceeds || !!proceedsStop}
            aria-describedby={proceedsStop ? proceedsId : undefined} onClick={() => void continueOut(proceeds!)}>{t(proceeds ? 'move.continueMove' : 'move.continuePending')}</button>
        </>}
        {actionError}
      </>}
      {!s.historySaved && <p role="alert">{t('move.notSaved')}</p>}
      <SwapRecoverySaveStatus c={c} />
      {!s.unreadableKept && s.error !== 'move.unreadableNotKept' && <p role="alert">{t('move.unreadableNotKept')}</p>}
    </section>
    {stage !== 'move' && !restoring && localSwap(() => c.allowsRoute(stage === 'localIn' ? 'in' : 'out'))}
    {s.review && <MoveReviewSheet c={c} review={s.review} svc={svc} close={closeReview} />}
  </>;
}

function MoveReviewSheet({ c, review: r, svc, close }: { c: MoveController; review: MoveReview; svc: AppServicesValue; close: () => void }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useModalDialog(box, heading, close);
  const incoming = r.form.direction === 'in', decimals = incoming ? r.route.evmDecimals : r.route.localDecimals;
  const symbol = symbolOf(svc.net, r.form.asset), fmt = (v: bigint) => `${toDecimalString(v, decimals)} ${symbol}`;
  // Network fees are paid in the sending network's own currency (config: Ether on Sepolia, PDEX on Polkadex).
  const fees = incoming ? svc.net.bridge!.nativeCurrency : { decimals: svc.net.assets.PDEX.decimals, symbol: symbolOf(svc.net, 'PDEX') };
  const native = (v: bigint) => `${toDecimalString(v, fees.decimals)} ${fees.symbol}`;
  const sale = r.sell, chain = svc.net.bridge!.chainName;
  const explorer = { url: svc.net.bridge!.explorerUrl, name: svc.net.bridge!.explorerName };
  const arrives = `${toDecimalString(r.received, incoming ? r.route.localDecimals : r.route.evmDecimals)} ${symbol}`;
  // Timeout 0 (testnet): the transfer has no deadline, cannot expire and is never refunded by timeout.
  const noDeadline = r.timeoutSeconds === 0;
  // An existing but insufficient allowance must be revoked before a new grant.
  const [note, action] = sale ? ['move.sell.note', 'move.sell.confirm'] as const
    : r.evm?.approval
      ? r.evm.allowance > 0n ? ['move.resetApproval', 'move.resetLimit'] as const
        : ['move.approvalNote', 'move.approve'] as const
      : [noDeadline ? 'move.reviewNoteNoDeadline' : 'move.reviewNote', 'move.confirm'] as const;
  return <div className="sheet-backdrop"><div className="sheet" role="dialog" aria-modal="true" aria-labelledby="move-review-title" ref={box}>
    <div className="sheet-head"><h2 id="move-review-title" ref={heading} tabIndex={-1}>{t(sale ? 'move.sell.reviewTitle' : r.evm?.approval ? 'move.approvalTitle' : 'move.reviewTitle')}</h2><button type="button" className="icon-button" aria-label={t('wallet.close')} onClick={close}><CloseIcon /></button></div>
    <p>{t(incoming ? 'move.in' : 'move.out', { chain, network: svc.net.label })}</p>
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
      <div><dt>{t('move.networkFeeLabel', { network: incoming ? chain : svc.net.label })}</dt><dd>
        {/* The same amount as the card and the balance check: Ethereum prices can move before the wallet opens (#502). */}
        {incoming ? <>{native(bridgeBudget(r.amount, r.tokenFee, 0n, r.networkFee, false).native)} <span className="dd-note">{t('move.networkFeeNote')}</span></> : native(r.networkFee)}
      </dd></div>
      {!sale && <div><dt>{t('move.receiveAmount')}</dt><dd>{arrives}</dd></div>}
      <div><dt>{t('move.receivingWallet')}</dt><dd><AddressLine address={r.recipient} explorer={explorer} /></dd></div>
      {r.pasted ? <div><dt>{t('move.pastedLabel')}</dt><dd><label className="check"><input type="checkbox" checked={s.recipientConfirmed} onChange={(e) => c.confirmRecipient(e.target.checked)} />{incoming ? t('move.confirmAddressCheck') : t('move.confirmEvmAddressCheck', { chain })}</label></dd></div>
        : <div><dt>{t('move.recipientKind')}</dt><dd>{t('move.recipientConnected')}</dd></div>}
      <div><dt>{t('move.blockListLabel')}</dt><dd>{t(r.blockList !== 'clear' ? 'move.blockList.notChecked'
        : incoming ? 'move.blockList.senderClear' : 'move.blockList.recipientClear')}</dd></div>
      <div><dt>{t('move.expiryLabel')}</dt><dd>{noDeadline ? t('move.expiryNone') : windowText(r.timeoutSeconds)}</dd></div>
    </dl>
    {!!r.pdexLacking && <p className="note note-warn">{t('move.needsPdex', { asset: symbol, need: amountText(svc.net, r.pdexLacking, 'PDEX', 'up'), walletMin: limitVars(svc.net).walletMin })}</p>}
    {r.typed !== r.amount && <p className="note">{t('move.roundedFrom', { typed: fmt(r.typed) })}</p>}
    {r.dailyLeft !== undefined && <p className="note">{t('move.dailyRemaining', {
      left: `${toDecimalString(r.dailyLeft, r.route.evmDecimals)} ${symbol}`,
    })}</p>}
    {r.cap !== null && <p className="note">{t('move.capNote', { cap: `${toDecimalString(r.cap, r.route.localDecimals)} ${symbol}` })}</p>}
    <p className={noDeadline ? 'note note-warn' : 'note'}>{t(noDeadline ? 'move.expiryNoteNone' : 'move.expiryNote')}</p>
    <p className="note">{t(note, { token: symbol })}</p>
    <details><summary>{t('move.details')}</summary><dl className="kv">
      <div><dt>{t('move.contract')}</dt><dd><AddressLine address={r.route.contract} explorer={explorer} /></dd></div>
      <div><dt>{t('move.detailsToken')}</dt><dd>{r.token.toLowerCase() === r.route.contract.toLowerCase() ? t('move.detailsTokenSame') : <AddressLine address={r.token} explorer={explorer} />}</dd></div>
      <div><dt>{t('move.detailsHost')}</dt><dd><AddressLine address={svc.net.bridge!.host} explorer={explorer} /></dd></div>
      <div><dt>{t('move.sourceWallet')}</dt><dd><AddressLine address={r.sender} explorer={explorer} /></dd></div>
    </dl><code className="move-address">{r.callHex}</code></details>
    {s.error && <p key={s.errorSeq} className="issue issue-block" role="alert">{tKey(s.error, { chain, network: svc.net.label, ...s.errorVars }, 'move.unavailable')}</p>}
    <div className="sheet-actions">
      <button type="button" className="btn btn-ghost" onClick={close}>{t('swap.cancel')}</button>
      <button type="button" className="btn btn-cta" disabled={s.busy || (r.pasted && !s.recipientConfirmed)} onClick={() => void c.confirm()}>{t(s.busy ? 'move.checking' : action)}</button>
    </div>
  </div></div>;
}
