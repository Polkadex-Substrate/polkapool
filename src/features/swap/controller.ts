// The Swap screen's state, outside React. React reads it through
// useSyncExternalStore, so no subscription's lifetime depends on a handler's
// identity (UX rule 7.2a), and every path is tested without a DOM against a
// fake ChainSession (test/ui/controller.test.ts).
//
// It orchestrates; core decides. On each new head: reserves, quote, balances,
// and the cross-check (at most every 6 s). On input: a 300 ms debounce, then
// a quote. Before the wallet: a fresh quote at the head when Confirm was
// pressed, the cross-check, preflight and the pre-sign rule
// (core/quotes/refresh.ts). The call that goes to the wallet is the one the
// review showed, byte for byte. A read that cannot be made keeps the review
// open with a message (DECISIONS 132); it never closes without a word.

import { must, mustAmount } from '../../core/errors/invariant.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { parseAmount, type ParseResult } from '../../core/amounts/parse.ts';
import { toDecimalString } from '../../core/amounts/format.ts';
import { checkSs58, publicKeyOf, type Blake2b512 } from '../../core/encoding/ss58.ts';
import type { AssetKindJson } from '../../core/encoding/assetKind.ts';
import { initialTx, isTerminal, SETTLE_EVERY_BLOCKS, txStep, type TxEvent, type TxState } from '../../core/lifecycle/txMachine.ts';
import { integrityVerdict, quoteDeviationBps, toPoolOrder, type IntegrityVerdict, type PoolReserves } from '../../core/quotes/integrity.ts';
import { presignDecision, quoteView, type QuoteView } from '../../core/quotes/refresh.ts';
import { confirmFailure, headStalled, isConfirmFailure, type ConfirmFailure } from '../../core/swap/confirmNotice.ts';
import { preflightSwap, type PreflightCode, type PreflightContext, type PreflightIssue, type PreflightResult, type SwapAsset, type SwapKind } from '../../core/swap/preflight.ts';
import { effectiveProtection } from '../../core/swap/protectionInput.ts';
import { buildReview, confirmAllowed, swapResult, type ReviewModel } from '../../core/swap/review.ts';
import { legInBlock, supportCodeOf, type ActivityRecord } from '../../core/activity/activity.ts';
import { APPROVAL_ACCOUNT, APPROVAL_INVALID, mapFailureCode, statusRefusal, type UserError } from '../../core/errors/polkadexErrors.ts';
import type { CountryStop } from '../../core/status/statusFile.ts';
import { planUsdt, trialRefusal } from '../../core/trial.ts';
import type { AssetBalance, NativeBalance } from '../../core/amounts/balances.ts';
import { readFeePaid, readSwapExecuted, type SwapWant } from '../../chain/events.ts';
import type { CrossCheckRun } from '../../chain/crossCheck.ts';
import type { ConnState } from '../../chain/client.ts';
import type { Quote, QuoteRequest } from '../../chain/quotes.ts';
import { CallChangedError } from '../../chain/callChanged.ts';
import type { CallDescription, ChainSession, Head } from '../../chain/swapSession.ts';
import { planSwap, type SwapPlan } from '../../chain/swapTx.ts';
import type { ActivityStore } from '../activity/store.ts';
import { isTxReference } from '../../core/tx/reference.ts';

export const CROSS_CHECK_EVERY_MS = 6000;

export interface SwapAccount { address: string; source?: string; signer: unknown }

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

export interface ControllerDeps {
  session: ChainSession;
  net: Readonly<PolkadexNetworkConfig>;
  configOk: boolean;
  /** The mainnet preview (docs/RELEASE.md section 11a); absent everywhere else. */
  lookOnly?: boolean;
  approvalsAllowed: boolean;
  statusAllows(): boolean;
  /** The visitor's country, when that is why statusAllows says no (DECISIONS 315). */
  countryStop?(): CountryStop | null;
  hasRecentStatus?(): boolean;
  /** Calls back on every status answer, so the checks run again at once and never wait for the next block (issue 153). */
  onStatusChange?(cb: () => void): () => void;
  refreshStatus?(): Promise<boolean>;
  activity: ActivityStore;
  storage: StorageLike | null;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  now(): number;
  /** Monotonic milliseconds for durations (head stall); falls back to now() when absent. */
  mono?(): number;
  randomId(): string;
  appCommit: string;
  hash: Blake2b512;
}

export interface FormState { from: SwapAsset; kind: SwapKind; text: string; preset: number | null; custom: string; keepAlive: boolean }

export type RouteCheck = (() => boolean) | null;

export interface ReviewState {
  /** A staged review keeps its original direction even when the workspace changes. */
  routeAllows: RouteCheck;
  /** Identity of this review: confirm() acts only on the review it was started for. */
  id: number;
  plan: SwapPlan;
  call: CallDescription;
  model: ReviewModel;
  quote: Quote;
  typedText: string;
  deviationShown: boolean;
  deviationBps: number | null;
  singleSource: boolean;
  acknowledged: boolean;
  retyped: string;
  /** notConfirmed: the fresh reads before the wallet could not be made; nothing was sent, Confirm reads again. */
  notice: null | 'priceChanged' | 'deviation' | ConfirmFailure;
  checking: boolean;
}

export interface TxView {
  /** Only a swap reviewed as a journey step may write a recovery checkpoint. */
  staged: boolean;
  state: TxState;
  retracted: boolean;
  record: ActivityRecord;
  plan: SwapPlan;
  from: SwapAsset;
  to: SwapAsset;
  result: ReturnType<typeof swapResult> | null;
  feePaid: bigint | null;
}

export type Notice = null | 'move.paused' | 'conn.upgraded' | 'swap.noQuote' | 'swap.accountChanged' | 'swap.callChanged' | 'activity.notSaved' | 'action.refused' | 'review.readFailed';

export interface SwapSnapshot {
  conn: ConnState;
  head: Head | null;
  form: FormState;
  account: string | null;
  amount: ParseResult;
  protectionBps: number;
  protectionError: string | null;
  pool: 'unknown' | 'none' | 'empty' | 'ok';
  quote: Quote | null;
  quoteView: QuoteView;
  quoteFailed: boolean;
  balances: { native: NativeBalance; usdt: AssetBalance } | null;
  fee: bigint | null | 'failed';
  crossCheck: CrossCheckRun | null;
  integrity: IntegrityVerdict | null;
  preflight: PreflightResult;
  review: ReviewState | null;
  /** Review can join a read already in progress, or has been requested for this form. */
  reviewWait: 'available' | 'checking' | null;
  confirmEnabled: boolean;
  tx: TxView | null;
  notice: Notice;
  selfCheckProblems: string[] | null;
}

// Only pair-wide restrictions prevent changing direction. The current amount,
// wallet and quote may be unusable precisely because the user needs to switch.
export function pairBlocked(check: PreflightResult): boolean {
  return check.issues.some(i => [
    'config', 'approvalsOff', 'connecting', 'offline', 'wrongNetwork', 'signing',
    'capability', 'status', 'poolUnknown', 'noPool',
  ].includes(i.code));
}

/** The blocks for an amount that the balances cannot cover with the fee (issue 329), or that a swap limit refuses. */
const OVER_BALANCE: readonly PreflightCode[] = ['notEnough', 'keepMin', 'feeShort', 'trialCap', 'singleSourceCap'];

const ASSET_KIND = (net: Readonly<PolkadexNetworkConfig>, a: SwapAsset): AssetKindJson => (a === 'PDEX' ? net.assets.PDEX.kind : (net.assets.USDT?.kind ?? 'Native'));
const other = (a: SwapAsset): SwapAsset => (a === 'PDEX' ? 'USDT' : 'PDEX');
/** The plan's exact side, to find its own SwapExecuted among the extrinsic's events (audit MON-17). */
/**
 * The user's own SwapExecuted (audit MON-17, roadmap S8-2): by and to the
 * signer, for the plan's pair, with the plan's exact amount. A signer that
 * does not decode gives an empty key, which matches no event.
 */
const wantOf = (p: SwapPlan, signer: string, hash: Blake2b512): SwapWant =>
  ({ kind: p.kind, amount: p.kind === 'exactIn' ? p.amountIn : p.amountOut, account: publicKeyOf(signer, hash), path: p.path });

export function decimalsOf(net: Readonly<PolkadexNetworkConfig>, a: SwapAsset): number {
  return a === 'PDEX' ? net.assets.PDEX.decimals : (net.assets.USDT?.decimals ?? 0);
}

const REFERENCE_KEY = (net: string): string => `polkapool:v1:${net}:reference`;

/** A stored finalized reference older than this is not used (it would only cause false second looks). */
export const STORED_REFERENCE_MAX_AGE_MS = 60 * 60_000;

export class SwapController {
  private readonly d: ControllerDeps;
  private listeners = new Set<() => void>();
  private snap: SwapSnapshot;
  private conn: ConnState;
  private head: Head | null = null;
  private headAtMs = 0;
  private monoNow(): number { return this.d.mono ? this.d.mono() : this.d.now(); }
  private form: FormState;
  private account: SwapAccount | null = null;
  private reserves: PoolReserves | null = null;
  private pool: SwapSnapshot['pool'] = 'unknown';
  private quote: { key: string; q: Quote } | null = null;
  private quoteFailedKey: string | null = null;
  private quoteSeq = 0;
  private quotingInput: object | null = null;
  // Only the newest read may publish a balance, including the read made by Confirm.
  private balanceSeq = 0;
  private balances: { address: string; v: { native: NativeBalance; usdt: AssetBalance } } | null = null;
  private fee: { key: string; v: bigint | 'failed' } | null = null;
  private feeInFlight: string | null = null;
  private crossCheck: CrossCheckRun | null = null;
  private crossCheckAt = -Infinity;
  private crossCheckInFlight: Promise<void> | null = null;
  private stored: { number: number; reserves: PoolReserves; savedMs: number } | null = null;
  private readingHead: Head | null = null;
  private queuedForm: { form: FormState; routeAllows: RouteCheck } | null = null;
  /** The over-the-balance block of the last full check and the form it checked (issue 329). */
  private balanceBlock: { form: FormState; issue: PreflightIssue } | null = null;
  private reviewSeq = 0;
  private verifying: string | null = null;
  /** The transaction in flight: its lifecycle input and its by-hash check (audit MON-7). */
  private live: { id: string; event(e: TxEvent): void; settle(): void } | null = null;
  /** The newest head number seen, and the one at the last by-hash check: an unknown outcome is checked again every SETTLE_EVERY_BLOCKS. */
  private seenHead = 0;
  private settleHead = 0;
  private firstOfSession = true;
  private review: ReviewState | null = null;
  private tx: TxView | null = null;
  private notice: Notice = null;
  private selfCheckProblems: string[] | null = null;
  private debounce: unknown = null;
  private unsubs: Array<() => void> = [];
  private stopped = false;

  constructor(d: ControllerDeps) {
    this.d = d;
    this.conn = d.session.state();
    this.form = { from: 'PDEX', kind: 'exactIn', text: '', preset: d.net.limits.protectionDefaultBps, custom: '', keepAlive: true };
    this.stored = this.readStoredReference();
    this.snap = this.derive();
  }

  // ---- React glue -------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): SwapSnapshot => this.snap;

  private emit(): void {
    this.snap = this.derive();
    // A form edit or a newly blocking issue cancels the click, even if it later clears.
    if (this.snap.reviewWait !== 'checking') this.queuedForm = null;
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  start(): void {
    this.stopped = false; // React StrictMode mounts, unmounts and mounts again
    const s = this.d.session;
    this.unsubs.push(s.onState((c) => { const was = this.conn; this.conn = c; this.followConnection(was, c); this.emit(); }));
    this.unsubs.push(s.onRuntimeChange(() => {
      this.fee = null;
      if (this.review || this.queuedForm) { this.review = null; this.queuedForm = null; this.notice = 'conn.upgraded'; }
      void this.runSelfCheck();
      void this.maybeEstimateFee();
      this.emit();
    }));
    this.unsubs.push(s.subscribeHeads((h) => this.onHead(h)));
    // Every status answer runs the checks again: a halt shows at once and a paused line clears at once (issue 153).
    if (this.d.onStatusChange) this.unsubs.push(this.d.onStatusChange(() => this.emit()));
    void this.runSelfCheck();
  }

  stop(): void {
    this.stopped = true;
    this.cancelQueuedReview();
    for (const u of this.unsubs) { try { u(); } catch { /* ignore */ } }
    this.unsubs = [];
    if (this.debounce !== null) this.d.clearTimeout(this.debounce);
  }

  // ---- inputs -------------------------------------------------------------
  setAccount(a: SwapAccount | null): void {
    const prev = this.account?.address ?? null;
    const prevSource = this.account?.source;
    this.account = a;
    // The same key from another extension was not checked in the open review. A fresh signer object
    // from the same extension (refresh, cross-tab reconnect) is the same signer, so compare the source.
    if ((a?.address ?? null) !== prev || a?.source !== prevSource) {
      if (this.review || this.queuedForm) this.notice = 'swap.accountChanged';
      this.queuedForm = null;
      this.review = null;
      this.balanceBlock = null;
      this.fee = null;
      this.balanceSeq++;
      this.balances = null;
      void this.refreshBalances();
      void this.maybeEstimateFee();
    }
    this.emit();
  }

  setText(text: string): void {
    this.form = { ...this.form, text };
    this.review = null;
    this.notice = null;
    this.scheduleQuote();
    this.emit();
  }

  setKind(kind: SwapKind): void {
    if (kind === this.form.kind) return;
    // The toggle is only offered for exact-in, so it never stays on out of sight.
    this.form = { ...this.form, kind, text: '', keepAlive: true };
    this.review = null;
    this.quote = null;
    this.emit();
  }

  selectLocal(from: SwapAsset): void {
    if (from === this.form.from || this.review || this.tx) return;
    // The status file or runtime can change before the next render.
    if (pairBlocked(this.preflightFor(null, false, null))) { this.emit(); return; }
    this.flip();
  }

  flip(): void {
    const from = other(this.form.from);
    this.form = { ...this.form, from, text: '', keepAlive: true };
    this.review = null;
    // A round trip can restore the exact same quote key before the new debounce fires.
    this.quoteSeq++;
    this.quoteFailedKey = null;
    this.quote = null;
    this.fee = null;
    this.emit();
    void this.maybeEstimateFee(); // the other direction has its own fee; do not wait for the next head
  }

  setPreset(bps: number): void { this.form = { ...this.form, preset: bps, custom: '' }; this.review = null; this.emit(); }
  setCustom(text: string): void { this.form = { ...this.form, preset: null, custom: text }; this.review = null; this.emit(); }
  setKeepAlive(on: boolean): void { this.form = { ...this.form, keepAlive: this.form.from === 'PDEX' ? on : true }; this.review = null; this.emit(); }

  useMax(): void {
    const max = this.snap.preflight.max;
    if (max === null || this.form.kind !== 'exactIn') return;
    this.setText(toDecimalString(max, decimalsOf(this.d.net, this.form.from)));
  }

  dismissNotice(): void { this.notice = null; this.emit(); }

  // ---- review and approval -----------------------------------------------
  routeReady(check: RouteCheck): boolean {
    if (!check || check()) return true;
    this.queuedForm = null;
    this.review = null;
    this.notice = 'move.paused';
    this.emit();
    return false;
  }

  openReview(routeAllows: RouteCheck = null): void {
    if (!this.routeReady(routeAllows)) return;
    const s = this.snap;
    if (s.reviewWait) {
      this.queuedForm = { form: this.form, routeAllows };
      this.notice = null;
      this.emit();
      return;
    }
    if (s.preflight.issues.length > 0 || !s.quote || !this.account) return;
    try {
      this.review = this.buildReviewState(s.quote, null, routeAllows);
      this.notice = null;
    } catch {
      // A missing figure or an unbuildable call: refuse plainly, nothing is sent.
      this.review = null;
      this.notice = 'action.refused';
    }
    this.emit();
  }

  setAcknowledged(on: boolean): void { if (this.review) { this.review = { ...this.review, acknowledged: on }; this.emit(); } }
  setRetyped(text: string): void { if (this.review) { this.review = { ...this.review, retyped: text }; this.emit(); } }
  cancelQueuedReview(): void {
    if (this.queuedForm) { this.queuedForm = null; this.emit(); }
  }

  cancelReview(): void { this.queuedForm = null; this.review = null; this.emit(); }

  async confirm(): Promise<void> {
    const r = this.review;
    const account = this.account;
    if (!r || r.checking || !account || !this.snap.confirmEnabled) return;
    try {
      this.review = { ...r, checking: true, notice: isConfirmFailure(r.notice) ? null : r.notice };
      this.emit();
      const stillThisReview = (): boolean => !this.stopped && this.review !== null && this.review.id === r.id;
      // Fresh quote (mandatory, LLD 3.5) at ONE block: the head when Confirm
      // was pressed. A head that lands meanwhile does not void it: it is one
      // consistent block, the reviewed limits are checked against it below, and
      // the chain enforces the same limits at inclusion.
      const pinned = must(this.head, 'head'); // An enabled review requires a head; heads are never cleared.
      // A head stream that has gone quiet would pin the same old block for every press: say so, read nothing.
      if (headStalled(this.headAtMs, this.monoNow(), this.d.session.blockTimeMs())) { this.review = { ...r, checking: false, notice: 'notConfirmedStalled' }; this.emit(); return; }
      const out = await this.d.session.quote(this.requestFor(r.plan), pinned).catch(() => 'error' as const);
      // The cross-check and the balances are read again for every re-quote,
      // whatever their age: nothing is sent on figures from before the review.
      await this.runCrossCheck(true);
      if (!stillThisReview()) return; // A cancelled check must not claim the next balance read.
      const balancesRead = await this.refreshBalances(true);
      if (!stillThisReview()) return; // cancelled meanwhile, or another review is open now
      // A read that could not be made keeps the review open and says so; Confirm reads everything again.
      if (out === 'error' || !balancesRead) { this.review = { ...r, checking: false, notice: confirmFailure(out !== 'error', balancesRead) }; this.emit(); return; }
      const fresh = typeof out === 'object' ? out : null;
      if (fresh) this.quote = { key: this.keyFor(this.form), q: fresh };
      const integrity = fresh ? this.integrityFor(fresh) : null;
      const decision = presignDecision(
        { kind: r.plan.kind, amountIn: r.quote.amountIn, amountOut: r.quote.amountOut, deviationShown: r.deviationShown },
        fresh, integrity, this.d.net.limits.reconfirmIfWorseBps,
      );
      this.snap = this.derive();
      if (decision.action === 'refuse') {
        this.review = null;
        if (decision.reason === 'noQuote') this.notice = 'swap.noQuote';
        this.emit();
        return;
      }
      // The full pre-flight again on the fresh quote (balance, fee, minimum,
      // cap), with nothing skipped as "updating": any issue, or anything not
      // yet known, stops it. Nothing is sent on a guess.
      const quoted = must(fresh, 'quote'); // presignDecision refuses without one
      const check = this.preflightFor(quoted, true, integrity);
      if (check.issues.length > 0) { this.review = null; this.emit(); return; }
      if (decision.action === 'reReview') {
        this.review = this.buildReviewState(quoted, decision.reason, r.routeAllows);
        this.emit();
        return;
      }
      // The call keeps the reviewed limits, which a cheaper fresh quote can hide: the
      // balance must cover the most it can take. If only those fail, the fresh
      // figures are shown for a new look, with limits that fit (audit MON-16).
      const plan = r.plan;
      const signed = { spend: plan.kind === 'exactIn' ? plan.amountIn : plan.amountInMax, leastOut: plan.kind === 'exactIn' ? plan.amountOutMin : plan.amountOut };
      if (this.preflightFor(quoted, true, integrity, signed).issues.length > 0) {
        this.review = this.buildReviewState(quoted, 'priceChanged', r.routeAllows);
        this.emit();
        return;
      }
      // The status file is read again right before the wallet opens (fail closed).
      const statusReady = this.d.refreshStatus ? await this.d.refreshStatus().catch(() => false) : true;
      if (!stillThisReview()) return;
      if (!statusReady || !this.d.statusAllows()) { this.review = null; this.emit(); return; }
      if (!this.routeReady(r.routeAllows)) return;
      this.startTx(r, account);
    } catch {
      // An invariant failed (a required figure is missing): refuse, never send on a guess.
      this.review = null;
      this.notice = 'action.refused';
      this.emit();
    }
  }

  resetTx(): void {
    if (this.tx && !isTerminal(this.tx.state) && this.tx.state.name !== 'inBlock' && this.tx.state.name !== 'unconfirmed') return;
    this.tx = null;
    this.form = { ...this.form, text: '' };
    this.quote = null;
    this.emit();
  }

  // ---- internals ----------------------------------------------------------
  private keyFor(f: FormState): string { return `${f.from}:${f.kind}:${f.text.trim()}`; }

  private parsed(f: FormState = this.form): ParseResult {
    const typed = f.kind === 'exactIn' ? f.from : other(f.from);
    return parseAmount(f.text, decimalsOf(this.d.net, typed));
  }

  private requestFor(p: SwapPlan): QuoteRequest {
    return p.kind === 'exactIn'
      ? { kind: 'exactIn', from: p.path[0], to: p.path[1], amount: p.amountIn }
      : { kind: 'exactOut', from: p.path[0], to: p.path[1], amount: p.amountOut };
  }

  private scheduleQuote(): void {
    if (this.debounce !== null) this.d.clearTimeout(this.debounce);
    this.debounce = this.d.setTimeout(() => { this.debounce = null; if (this.head) void this.refreshInput(this.head); }, this.d.net.limits.requoteDebounceMs);
  }

  private async refreshInput(h: Head): Promise<void> {
    const request = this.quotingInput = {};
    await this.requote(h);
    if (request !== this.quotingInput) return;
    this.quotingInput = null;
    this.finishRead(true);
  }

  private onHead(h: Head): void {
    if (this.head && h.number < this.head.number) return;
    this.head = h;
    this.readingHead = h;
    this.quotingInput = null;
    // This block will quote the current input, replacing its outstanding timer.
    if (this.debounce !== null) { this.d.clearTimeout(this.debounce); this.debounce = null; }
    this.headAtMs = this.monoNow();
    this.settleOnHead(h.number);
    this.emit(); // the displayed quote may now be one block old: "Updating"
    void this.refreshAtHead(h);
  }

  /** Finish a click once the current read has settled. Never build from the previous snapshot. */
  private finishRead(ok: boolean): void {
    if (this.queuedForm) {
      if (!ok) this.notice = 'review.readFailed';
      else if (this.readingHead || this.debounce !== null || this.quotingInput !== null) return;
      const { routeAllows } = this.queuedForm;
      this.queuedForm = null;
      this.snap = this.derive();
      if (ok && this.snap.preflight.issues.length === 0) { this.openReview(routeAllows); return; }
    }
    this.emit();
  }

  private async refreshAtHead(h: Head): Promise<void> {
    const r = await this.d.session.reserves(h).catch(() => null);
    if (this.stopped || this.head !== h) return;
    if (r === null) this.reserves = null;
    else if (r === 'none') { this.reserves = null; this.pool = 'none'; }
    else { this.reserves = r; this.pool = r[0] === 0n || r[1] === 0n ? 'empty' : 'ok'; }
    this.emit();
    // A new edit can replace this quote without waiting for the old one.
    void this.refreshInput(h);
    void this.maybeCrossCheck();
    void this.maybeEstimateFee();
    const balances = await this.refreshBalances();
    if (this.stopped || this.readingHead !== h) return;
    this.readingHead = null;
    if (balances && r !== null && this.notice === 'review.readFailed') this.notice = null;
    this.finishRead(balances && r !== null);
  }

  private async requote(h: Head): Promise<void> {
    const f = this.form;
    const amount = this.parsed(f);
    if (!amount.ok || this.pool !== 'ok') return;
    const key = this.keyFor(f);
    const from = ASSET_KIND(this.d.net, f.from);
    const to = ASSET_KIND(this.d.net, other(f.from));
    const seq = ++this.quoteSeq;
    const out = await this.d.session.quote({ kind: f.kind, from, to, amount: amount.value }, h).catch(() => 'error' as const);
    if (this.stopped || this.head !== h || seq !== this.quoteSeq || key !== this.keyFor(this.form)) return; // a newer request owns the screen
    if (out === 'error' || out === 'no-quote') { this.quoteFailedKey = key; this.quote = null; }
    else if (out === 'no-pool') { this.pool = 'none'; this.quote = null; }
    else if (out === 'no-liquidity') { this.pool = 'empty'; this.quote = null; }
    else { this.quote = { key, q: out }; this.quoteFailedKey = null; }
    this.emit();
    void this.maybeEstimateFee();
  }

  /** Reads the account's balances; true when they were read for the account still connected. */
  private async refreshBalances(confirming = false): Promise<boolean> {
    // Confirm owns its read. A later block must not displace it or force endless retries.
    if (!confirming && this.review?.checking) return false;
    const a = this.account;
    if (!a) return false;
    const seq = ++this.balanceSeq;
    const v = await this.d.session.balances(a.address).catch(() => null);
    if (this.stopped || seq !== this.balanceSeq || this.account?.address !== a.address) return false;
    if (!v) { if (!confirming) this.balances = null; return false; }
    this.balances = { address: a.address, v };
    this.emit();
    return true;
  }

  private feeKey(): string | null {
    if (!this.account) return null;
    return `${this.account.address}:${this.form.from}:${this.form.kind}:${this.d.session.capabilities().specVersion}`;
  }

  private async maybeEstimateFee(): Promise<void> {
    const key = this.feeKey();
    if (!key || !this.account || this.feeInFlight === key) return;
    if (this.fee && this.fee.key === key && this.fee.v !== 'failed') return;
    const account = this.account;
    const q = this.quote?.q ?? null;
    this.feeInFlight = key;
    let v: bigint | 'failed' | null;
    if (q) {
      v = await this.estimateFor(q, account.address);
    } else {
      // Nothing typed yet: the fee of a swap this size does not depend on the amount, and Max needs it
      // before any amount exists. A one-token probe quote stands in; it is never shown as a price.
      v = await this.probeFee(account.address);
    }
    this.feeInFlight = null;
    if (v === null || this.stopped || key !== this.feeKey()) return;
    this.fee = { key, v };
    this.emit();
  }

  /** The fee of the swap that quote `q` plans; null when no plan can be made (preflight says why). */
  private async estimateFor(q: Quote, address: string): Promise<bigint | 'failed' | null> {
    let plan: SwapPlan;
    try {
      plan = planSwap(q, { protectionBps: this.protection().bps, sendTo: address, keepAlive: this.form.keepAlive }, this.d.net.limits);
    } catch {
      return null; // an inconsistent quote cannot be planned; preflight says why
    }
    return this.d.session.estimateFee(plan, address).catch(() => 'failed' as const);
  }

  private async probeFee(address: string): Promise<bigint | 'failed' | null> {
    const f = this.form;
    const h = this.head;
    if (f.kind !== 'exactIn' || this.pool !== 'ok' || !h) return null; // not yet possible: wait for the pool and a head
    const amount = 10n ** BigInt(decimalsOf(this.d.net, f.from));
    const out = await this.d.session.quote(
      { kind: 'exactIn', from: ASSET_KIND(this.d.net, f.from), to: ASSET_KIND(this.d.net, other(f.from)), amount }, h,
    ).catch(() => 'error' as const);
    if (out === 'error') return 'failed';
    // No price or an unplannable quote: no fee can be worked out, and "working" must not stay on screen for ever.
    if (typeof out !== 'object') return 'failed';
    return (await this.estimateFor(out, address)) ?? 'failed';
  }

  /** The fee estimate failed: ask again now (also tried at every new block). */
  retryFee(): void {
    if (this.fee && this.fee.v !== 'failed') return;
    void this.maybeEstimateFee();
  }

  private async maybeCrossCheck(): Promise<void> {
    if (this.d.now() - this.crossCheckAt < CROSS_CHECK_EVERY_MS) return;
    await this.runCrossCheck();
  }

  /** Runs the cross-check; `forceNew` waits out one already in flight and starts another. */
  private async runCrossCheck(forceNew = false): Promise<void> {
    if (this.crossCheckInFlight) {
      if (!forceNew) return this.crossCheckInFlight;
      await this.crossCheckInFlight;
    }
    return this.startCrossCheck();
  }

  private startCrossCheck(): Promise<void> {
    if (this.crossCheckInFlight) return this.crossCheckInFlight;
    this.crossCheckInFlight = (async () => {
      const run = await this.d.session.crossCheck().catch(() => null);
      this.crossCheckInFlight = null;
      if (this.stopped || !run) return;
      this.crossCheck = run;
      this.crossCheckAt = this.d.now();
      if (run.reference) this.writeStoredReference(run.reference);
      this.emit();
    })();
    return this.crossCheckInFlight;
  }

  private async runSelfCheck(): Promise<void> {
    const p = await this.d.session.selfCheck().catch(() => ['self-check could not be read']);
    if (this.stopped) return;
    this.selfCheckProblems = p;
    this.emit();
  }

  private readStoredReference(): { number: number; reserves: PoolReserves; savedMs: number } | null {
    try {
      const t = this.d.storage?.getItem(REFERENCE_KEY(this.d.net.id));
      if (!t) return null;
      const o = JSON.parse(t) as { number?: unknown; pdex?: unknown; usdt?: unknown; savedMs?: unknown };
      if (typeof o.number !== 'number' || typeof o.pdex !== 'string' || typeof o.usdt !== 'string') return null;
      if (!/^\d{1,39}$/.test(o.pdex) || !/^\d{1,39}$/.test(o.usdt)) return null;
      if (typeof o.savedMs !== 'number' || !Number.isSafeInteger(o.savedMs)) return null; // no age, no use
      const ref = { number: o.number, reserves: [BigInt(o.pdex), BigInt(o.usdt)] as const, savedMs: o.savedMs };
      return this.storedUsable(ref) ? ref : null;
    } catch {
      return null;
    }
  }

  /** A stored reference is used only while it is younger than STORED_REFERENCE_MAX_AGE_MS (and not from the future). */
  private storedUsable(ref: { savedMs: number } | null): boolean {
    if (!ref) return false;
    const age = this.d.now() - ref.savedMs;
    return age >= 0 && age <= STORED_REFERENCE_MAX_AGE_MS;
  }

  private writeStoredReference(ref: { number: number; reserves: PoolReserves }): void {
    try {
      this.d.storage?.setItem(REFERENCE_KEY(this.d.net.id), JSON.stringify({
        number: ref.number, pdex: ref.reserves[0].toString(), usdt: ref.reserves[1].toString(), savedMs: this.d.now(),
      }));
    } catch { /* a backstop only */ }
  }

  private protection(): { bps: number; customError: string | null } {
    return effectiveProtection({ preset: this.form.preset, custom: this.form.custom }, this.d.net.limits);
  }

  private integrityFor(q: Quote): IntegrityVerdict | null {
    if (!this.crossCheck) return null;
    const qr = toPoolOrder(this.form.from === 'PDEX', q.reserveIn, q.reserveOut);
    const ref = this.crossCheck.reference;
    const dev = quoteDeviationBps(qr, ref?.reserves ?? null);
    const stored = this.firstOfSession && this.storedUsable(this.stored) ? this.stored : null;
    const storedDev = quoteDeviationBps(qr, stored?.reserves ?? null);
    const referenceAgeBlocks = ref ? q.at.number - ref.number : null;
    return integrityVerdict({ consistency: q.consistency, crossCheck: this.crossCheck.result, deviationBps: dev, storedDeviationBps: storedDev, referenceAgeBlocks }, this.d.net.limits);
  }

  private buildReviewState(q: Quote, notice: ReviewState['notice'], routeAllows: RouteCheck): ReviewState {
    const account = must(this.account, 'account');
    const p = this.protection();
    const plan = planSwap(q, { protectionBps: p.bps, sendTo: account.address, keepAlive: this.form.keepAlive }, this.d.net.limits);
    const call = this.d.session.describe(plan);
    // Both callers have passed preflight, which requires balances and a numeric fee.
    const fee = mustAmount(this.fee?.v, 'fee');
    const model = buildReview({
      kind: q.kind, from: this.form.from, to: other(this.form.from),
      quote: q, protectionBps: p.bps, fee, balances: must(this.balances, 'balances').v, keepAlive: this.form.keepAlive, minBalancePdex: this.d.net.assets.PDEX.minBalance, limits: this.d.net.limits,
    });
    const integrity = this.integrityFor(q);
    return {
      id: ++this.reviewSeq, routeAllows, plan, call, model, quote: q, typedText: this.form.text,
      deviationShown: !!integrity?.review, deviationBps: integrity?.review ? integrity.shownDeviationBps : null,
      singleSource: !!integrity?.singleSource, acknowledged: false, retyped: '', notice, checking: false,
    };
  }

  private startTx(r: ReviewState, account: SwapAccount): void {
    const now = this.d.now();
    const id = this.d.randomId();
    const amounts: Record<string, string> = r.plan.kind === 'exactIn'
      ? { in: r.plan.amountIn.toString(), out: r.plan.amountOut.toString(), outMin: r.plan.amountOutMin.toString() }
      : { in: r.plan.amountIn.toString(), out: r.plan.amountOut.toString(), inMax: r.plan.amountInMax.toString() };
    amounts.fee = must(r.model.networkFee, 'fee').amount.toString();
    const record: ActivityRecord = {
      v: 1, id, network: this.d.net.id, account: account.address, kind: 'swap', createdMs: now, updatedMs: now,
      state: 'built', legs: [{ chain: 'polkadex', kind: 'swap', state: 'built' }], amounts,
      pair: { from: this.form.from, to: other(this.form.from), kind: r.plan.kind }, appCommit: this.d.appCommit, supportCode: supportCodeOf(undefined, id),
    };
    this.tx = { staged: r.routeAllows !== null, state: initialTx(), retracted: false, record, plan: r.plan, from: this.form.from, to: other(this.form.from), result: null, feePaid: null };
    this.review = null;
    this.firstOfSession = false;
    this.save(this.tx.record);
    const update = (fn: (t: TxView) => TxView): void => {
      if (!this.tx || this.tx.record.id !== id) return;
      this.tx = fn(this.tx);
      const { note: _old, ...leg0 } = this.tx.record.legs[0];
      const note = this.tx.state.note;
      this.tx = { ...this.tx, record: { ...this.tx.record, updatedMs: this.d.now(), state: this.tx.state.name, legs: [{ ...leg0, state: this.tx.state.name, ...(note ? { note } : {}) }] } };
      this.save(this.tx.record);
      this.emit();
      // Included but its events could not be read, or sent with no answer: settle it by hash on the network.
      if (this.tx.state.name === 'unconfirmed' && (this.tx.state.note === 'outcomeUnknown' || this.tx.state.note === 'sendUnknown' || this.tx.state.note === 'expiryCheck')) void this.settleByHash(id, update);
    };
    let refusal: UserError | undefined;
    let walletRequested = false;
    const event = (e: TxEvent): void => update((t) => {
      const next = txStep(t.state, e);
      const state = refusal && !walletRequested && next.name === 'rejected'
        ? { ...next, failure: { code: refusal.code } } : next;
      const retracted = t.retracted || (e.type === 'pool' && e.status === 'Retracted');
      const err = state.failure ? { code: state.failure.code, copyKey: mapFailureCode(state.failure.code).main } : null;
      const leg = { ...legInBlock(t.record.legs[0], state.blockHash, e), ...(err ? { error: err } : {}) };
      return { ...t, state, retracted, record: { ...t.record, legs: [leg] } };
    });
    this.live = { id, event, settle: () => { void this.settleByHash(id, update); } };
    try {
      this.d.session.send(r.plan, r.call.callHex, account, {
        beforeWallet: () => {
          if (this.stopped) refusal = APPROVAL_INVALID;
          else if (this.account?.address !== account.address || this.account.source !== account.source) refusal = APPROVAL_ACCOUNT;
          else if (trialRefusal(this.d.net.trial, account.address, planUsdt(r.plan))) refusal = APPROVAL_INVALID;
          else if (!this.d.statusAllows() || (r.routeAllows && !r.routeAllows())) refusal = statusRefusal(this.d.hasRecentStatus);
          if (refusal) throw new Error('Cancelled before wallet approval');
        },
        onWalletRequest: () => { walletRequested = true; },
        emit: event,
        onSentBlock: (n) => update((t) => ({ ...t, record: { ...t.record, legs: [{ ...t.record.legs[0], sentBlock: n }] } })),
        onTxHash: (hash) => update((t) => isTxReference(hash)
          ? { ...t, record: { ...t.record, supportCode: supportCodeOf(hash, id), legs: [{ ...t.record.legs[0], txHash: hash }] } }
          : t),
        onIncluded: (info) => update((t) => {
          const exec = readSwapExecuted(info.events, wantOf(t.plan, t.record.account, this.d.hash));
          const result = swapResult({ requested: { from: t.plan.path[0], to: t.plan.path[1] }, executed: exec });
          const fee = readFeePaid(info.events);
          const amounts2 = { ...t.record.amounts };
          if (result.kind === 'amounts') { amounts2.inActual = result.paid.toString(); amounts2.outActual = result.received.toString(); }
          if (fee) amounts2.feePaid = fee.fee.toString();
          return { ...t, result, feePaid: fee ? fee.fee : t.feePaid, record: { ...t.record, amounts: amounts2 } };
        }),
      });
    } catch (e) {
      if (e instanceof CallChangedError) { this.tx = null; this.notice = 'swap.callChanged'; this.emit(); return; }
      update((t) => ({ ...t, state: txStep(t.state, { type: 'thrown', failure: { code: 'pool.Other' } }) }));
    }
    this.emit();
  }

  /**
   * Audit MON-7: when the socket drops the live watch is gone, so the
   * transaction in flight is told ('disconnected'); when it is back it is
   * settled by hash, and settleOnHead keeps doing that while it is unknown.
   */
  private followConnection(was: string, now: string): void {
    const t = this.tx, live = this.live;
    if (!t || !live || live.id !== t.record.id || isTerminal(t.state)) return;
    if (was === 'connected' && now !== 'connected') live.event({ type: 'disconnected' });
    else if (was !== 'connected' && now === 'connected') live.settle();
  }

  private settleOnHead(n: number): void {
    const t = this.tx, live = this.live;
    this.seenHead = n;
    if (!t || !live || live.id !== t.record.id || t.state.name !== 'unconfirmed' || t.state.note === 'noHash' || n - this.settleHead < SETTLE_EVERY_BLOCKS) return;
    live.settle();
  }

  /** One by-hash check of the swap in flight; its answer goes through the same lifecycle rules. */
  private async settleByHash(id: string, update: (fn: (t: TxView) => TxView) => void): Promise<void> {
    const t0 = this.tx;
    const leg = t0?.record.legs[0];
    if (!t0 || !leg?.txHash || leg.sentBlock === undefined || this.verifying === id) return;
    this.verifying = id;
    this.settleHead = this.seenHead;
    const v = await this.d.session.verify(leg.txHash, leg.sentBlock, wantOf(t0.plan, t0.record.account, this.d.hash)).catch(() => null);
    this.verifying = null;
    // Not found in an open window, or found with events that still say nothing: it
    // stays "checking"; settleOnHead checks again a few blocks later (audit MON-7).
    if (this.stopped || !v) return;
    if (!v.found) {
      // Conclusively in no final block of its window: the lifecycle rules decide (dropped or removed).
      if (v.eraExpired) update((t) => {
        const state = txStep(t.state, { type: 'recheck', result: { found: false, eraExpired: true } });
        const err = state.failure ? { code: state.failure.code, copyKey: mapFailureCode(state.failure.code).main } : null;
        return { ...t, state, record: { ...t.record, legs: [{ ...t.record.legs[0], ...(err ? { error: err } : {}) }] } };
      });
      return;
    }
    if (v.outcome.ok === null) return;
    update((t) => {
      const state = txStep(t.state, { type: 'recheck', result: { found: true, finalized: v.finalized, blockHash: v.blockHash, outcome: v.outcome } });
      // The result is already final in another block: this answer is about a block the chain dropped (#123).
      if (state.ignored && v.blockHash !== t.state.blockHash) return t;
      const err = state.failure ? { code: state.failure.code, copyKey: mapFailureCode(state.failure.code).main } : null;
      const amounts = { ...t.record.amounts };
      const result = v.swap ? swapResult({ requested: { from: t.plan.path[0], to: t.plan.path[1] }, executed: v.swap }) : t.result;
      if (result && result.kind === 'amounts') { amounts.inActual = result.paid.toString(); amounts.outActual = result.received.toString(); }
      if (v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
      const leg2 = { ...t.record.legs[0], blockHash: v.blockHash, blockNumber: v.blockNumber, ...(err ? { error: err } : {}) };
      return { ...t, state, result, feePaid: v.feePaid ?? t.feePaid, record: { ...t.record, amounts, legs: [leg2] } };
    });
  }

  private save(record: ActivityRecord): void {
    if (!this.d.activity.upsert(record)) this.notice = 'activity.notSaved';
  }

  /** The pre-flight rules for quote `q` against the current form, balances, fee and connection. */
  private preflightFor(q: Quote | null, fresh: boolean, integrity: IntegrityVerdict | null, signed: PreflightContext['signed'] = null): PreflightResult {
    const f = this.form;
    const net = this.d.net;
    const p = this.protection();
    const balances = this.balances && this.account && this.balances.address === this.account.address ? this.balances.v : null;
    const feeKey = this.feeKey();
    const fee = this.fee && this.fee.key === feeKey ? this.fee.v : null;
    const reserves = this.reserves ? (f.from === 'PDEX' ? { in: this.reserves[0], out: this.reserves[1] } : { in: this.reserves[1], out: this.reserves[0] }) : null;
    const usdt = net.assets.USDT;
    const selfOk = this.selfCheckProblems === null || this.selfCheckProblems.length === 0;
    const signing = this.d.session.capabilities().signing;
    return preflightSwap({
      lookOnly: this.d.lookOnly === true,
      configOk: this.d.configOk && selfOk && !!usdt,
      approvalsAllowed: this.d.approvalsAllowed,
      signingIssue: signing.ok ? null : signing.reason,
      swapCapability: this.d.session.capabilities().swap.ok && net.features.swap,
      connection: this.conn,
      statusAllows: this.d.statusAllows(), countryStop: this.d.countryStop?.() ?? null,
      pool: this.pool,
      reserves,
      kind: f.kind, from: f.from, to: other(f.from),
      typedDecimals: decimalsOf(net, f.kind === 'exactIn' ? f.from : other(f.from)),
      amount: this.parsed(f),
      protection: { bps: p.bps, valid: p.customError === null },
      quote: q,
      quoteFresh: fresh,
      account: this.account?.address ?? null,
      recipientValid: this.account ? checkSs58(this.account.address, this.d.hash).ok : false,
      balances,
      minBalances: { PDEX: net.assets.PDEX.minBalance, USDT: usdt?.minBalance ?? 1n },
      keepAlive: f.from === 'PDEX' ? f.keepAlive : true,
      fee,
      feeBufferBps: net.limits.feeBufferBps,
      feeInUsdt: { allowed: false, usdtForFee: null }, // FR-S7 stays behind its flag (off) until spike S3 proves the wallets
      integrity,
      singleSourceCapUsdt: net.limits.singleSourceSwapCapUsdt,
      trial: net.trial,
      signed,
    });
  }

  private derive(): SwapSnapshot {
    const f = this.form;
    const net = this.d.net;
    const amount = this.parsed(f);
    const p = this.protection();
    const key = this.keyFor(f);
    const q = this.quote && this.quote.key === key ? this.quote.q : null;
    const nowMs = this.d.now();
    const updating = this.readingHead && !this.review;
    const view = q && this.head
      ? updating || q.at.hash !== this.head.hash ? 'updating' : quoteView({ atBlock: q.at.number, fetchedAtMs: q.fetchedAtMs }, this.head.number, nowMs, net.limits)
      : 'none';
    const fresh = view === 'fresh';
    const balances = this.balances && this.account && this.balances.address === this.account.address ? this.balances.v : null;
    const feeKey = this.feeKey();
    const fee = this.fee && this.fee.key === feeKey ? this.fee.v : null;
    const integrity = q ? this.integrityFor(q) : null;
    const preflight = this.preflightFor(q, fresh, integrity);
    // A quote that neither the runtime nor the local maths could answer.
    if (preflight.issues.length > 0 && preflight.issues[0]?.code === 'quoting' && this.quoteFailedKey === key) {
      preflight.issues[0] = { code: 'noQuote', severity: 'block', copyKey: 'swap.noQuote', vars: {} };
    }
    // A block re-read makes the quote "Updating" for a moment (issue 329).
    // Meanwhile the over-the-balance block that the last full check found for
    // this form stays, so the error and the disabled button hold and no press
    // is queued. Each full check replaces it, and another form or account drops it.
    const first = preflight.issues[0];
    if (fresh) this.balanceBlock = first && OVER_BALANCE.includes(first.code) ? { form: f, issue: first } : null;
    else if (first?.code === 'updating' && this.balanceBlock?.form === f) preflight.issues[0] = this.balanceBlock.issue;
    const r = this.review;
    // While the review is open a new head makes the shown quote one block old;
    // that alone must not disable the button, because confirm() reads a fresh
    // quote at the current head before anything is sent.
    const waitingOnly = preflight.issues.every((i) => i.code === 'updating' || i.code === 'quoting');
    const canWait = !this.stopped && !r && !!this.account && !!this.quote && waitingOnly && (this.readingHead !== null || this.debounce !== null || this.quotingInput !== null);
    const reviewWait = canWait ? (this.queuedForm?.form === f ? 'checking' : 'available') : null;
    const confirmEnabled = !!r && !r.checking && waitingOnly
      && confirmAllowed(r.model.impactLevel, r.acknowledged, r.retyped, r.typedText);
    return {
      conn: this.conn, head: this.head, form: f, account: this.account?.address ?? null, amount,
      protectionBps: p.bps, protectionError: p.customError, pool: this.pool,
      quote: q, quoteView: view, quoteFailed: this.quoteFailedKey === key, balances, fee, crossCheck: this.crossCheck, integrity,
      preflight, review: r, reviewWait, confirmEnabled, tx: this.tx, notice: this.notice, selfCheckProblems: this.selfCheckProblems,
    };
  }
}
