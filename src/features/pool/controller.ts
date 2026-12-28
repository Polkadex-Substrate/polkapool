// The Pool screen's state, outside React (read through useSyncExternalStore,
// UX rule 7.2a), tested without a DOM against the fake ChainSession
// (test/ui/poolController.test.ts).
//
// It orchestrates; core decides. On each new head: the pool (reserves, total
// pool shares and the account's shares, all at that head), balances, and the
// cross-check (at most every 6 s). The deposit's other side and every figure
// of a withdrawal are computed locally from that read, so typing costs no
// network request. Before the wallet opens: a fresh read at the head when
// Confirm was pressed, the cross-check, balances, the full pre-flight, then
// the REVIEWED call is replayed against the fresh pool (core/pool/plan.ts
// poolPresign) and sent byte for byte, or the review re-opens with the new
// figures. A read that cannot be made keeps the review open with a message
// (DECISIONS 132); it never closes without a word.
//
// Lifecycle, results and Activity reuse the swap's: the same txMachine,
// success only on ExtrinsicSuccess, the result from the pallet's own event
// (LiquidityAdded / LiquidityRemoved), a by-hash check when the events could
// not be read, and a local Activity record.

import { confirmFailure, headStalled, isConfirmFailure, type ConfirmFailure } from '../../core/swap/confirmNotice.ts';
import { must, mustAmount } from '../../core/errors/invariant.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { parseAmount, type ParseResult } from '../../core/amounts/parse.ts';
import { toDecimalString } from '../../core/amounts/format.ts';
import type { AssetBalance, NativeBalance } from '../../core/amounts/balances.ts';
import { checkSs58, type Blake2b512 } from '../../core/encoding/ss58.ts';
import type { AssetKindJson } from '../../core/encoding/assetKind.ts';
import { initialTx, isTerminal, SETTLE_EVERY_BLOCKS, txStep, type TxEvent, type TxState } from '../../core/lifecycle/txMachine.ts';
import { integrityVerdict, quoteDeviationBps, type IntegrityVerdict } from '../../core/quotes/integrity.ts';
import { effectiveProtection } from '../../core/swap/protectionInput.ts';
import { legInBlock, supportCodeOf, type ActivityRecord } from '../../core/activity/activity.ts';
import { APPROVAL_ACCOUNT, APPROVAL_INVALID, mapFailureCode, statusRefusal, type UserError } from '../../core/errors/polkadexErrors.ts';
import type { CountryStop } from '../../core/status/statusFile.ts';
import { trialRefusal } from '../../core/trial.ts';
import {
  poolPresign, poolResult, shareAfterBps, type LiquidityPlan, type PoolSide, type PoolState,
} from '../../core/pool/plan.ts';
import { addRoom, preflightAdd, preflightRemove, type AddPreflight, type PoolCode, type PoolContext, type PoolIssue, type RemovePreflight, type RemoveRequest } from '../../core/pool/preflight.ts';
import { positionOf, type Position } from '../../core/pool/position.ts';
import { readFeePaid, readLiquidity } from '../../chain/events.ts';
import type { CrossCheckRun } from '../../chain/crossCheck.ts';
import type { ConnState } from '../../chain/client.ts';
import { CallChangedError } from '../../chain/callChanged.ts';
import type { CallDescription, ChainSession, Head } from '../../chain/swapSession.ts';
import type { ActivityStore } from '../activity/store.ts';
import { CROSS_CHECK_EVERY_MS, type SwapAccount } from '../swap/controller.ts';
import type { PoolTab } from './view.ts';
import { isTxReference } from '../../core/tx/reference.ts';

export interface PoolControllerDeps {
  session: ChainSession;
  net: Readonly<PolkadexNetworkConfig>;
  configOk: boolean;
  /** The mainnet preview (docs/RELEASE.md section 11a); absent everywhere else. */
  lookOnly?: boolean;
  approvalsAllowed: boolean;
  /** The status gate for new deposits ('poolAdd'). Withdrawals never ask it (PRD Appendix A). */
  statusAllowsAdd(): boolean;
  /** The visitor's country, when that is why statusAllowsAdd says no (DECISIONS 315). */
  countryStop?(): CountryStop | null;
  hasRecentStatus?(): boolean;
  /** Calls back on every status answer, so the deposit checks run again at once and never wait for the next block (issue 153). */
  onStatusChange?(cb: () => void): () => void;
  refreshStatus?(): Promise<boolean>;
  activity: ActivityStore;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  now(): number;
  /** Monotonic milliseconds for durations (head stall); falls back to now() when absent. */
  mono?(): number;
  randomId(): string;
  appCommit: string;
  hash: Blake2b512;
  /**
   * Whether the screen starts visible. The app builds the controller hidden
   * and the Pool page shows it while mounted, so a page nobody is looking at
   * costs no reads on every head (a change in flight is tracked either way).
   */
  startActive?: boolean;
}

export interface PoolForm {
  tab: PoolTab;
  side: PoolSide;
  text: string;
  /** Withdraw: a chosen percentage, or null when exact shares are typed in `sharesText`. */
  percent: number | null;
  sharesText: string;
  preset: number | null;
  custom: string;
}

export interface PoolReviewState {
  id: number;
  plan: LiquidityPlan;
  call: CallDescription;
  fee: bigint | null;
  /** Needed for withdrawals. Deposits with unknown holdings use 0 here and no projected total. */
  held: bigint;
  /** Deposit: share of the pool after, in basis points. */
  shareAfterBps: number | null;
  protectionBps: number;
  deviationShown: boolean;
  deviationBps: number | null;
  singleSource: boolean;
  /** notConfirmed: the fresh reads before the wallet could not be made; nothing was sent, Confirm reads again. */
  notice: null | 'changed' | 'wouldFail' | ConfirmFailure;
  checking: boolean;
}

export type PoolResult = ReturnType<typeof poolResult>;

export interface PoolTxView {
  state: TxState;
  retracted: boolean;
  record: ActivityRecord;
  plan: LiquidityPlan;
  result: PoolResult | null;
  feePaid: bigint | null;
  /** The position read after the change went through; null until then. */
  after: Position | null;
}

export type PoolNotice = null | 'conn.upgraded' | 'swap.accountChanged' | 'swap.callChanged' | 'activity.notSaved' | 'action.refused' | 'review.readFailed';

export interface PoolSnapshot {
  conn: ConnState;
  head: Head | null;
  form: PoolForm;
  account: string | null;
  protectionBps: number;
  protectionError: string | null;
  pool: 'unknown' | 'none' | 'empty' | 'ok';
  state: PoolState | null;
  fresh: boolean;
  held: bigint | null;
  position: Position | null;
  balances: { native: NativeBalance; usdt: AssetBalance } | null;
  fee: bigint | null | 'failed';
  crossCheck: CrossCheckRun | null;
  integrity: IntegrityVerdict | null;
  add: AddPreflight;
  remove: RemovePreflight;
  review: PoolReviewState | null;
  /** Review can join a read already in progress, or has been requested for this form. */
  reviewWait: 'available' | 'checking' | null;
  confirmEnabled: boolean;
  tx: PoolTxView | null;
  notice: PoolNotice;
  selfCheckProblems: string[] | null;
}

interface PoolReadAt { head: Head; address: string | null; pool: 'none' | 'empty' | 'ok'; state: PoolState | null; held: bigint | null }

/** The blocks for an amount that the balances cannot cover with the fee (issue 330). */
const OVER_BALANCE: readonly PoolCode[] = ['notEnough', 'feeShort'];

export class PoolController {
  private readonly d: PoolControllerDeps;
  private listeners = new Set<() => void>();
  private snap: PoolSnapshot;
  private conn: ConnState;
  private head: Head | null = null;
  private form: PoolForm;
  private account: SwapAccount | null = null;
  private read: PoolReadAt | null = null;
  // Only the newest read may publish a balance, including the read made by Confirm.
  private balanceSeq = 0;
  private balances: { address: string; v: { native: NativeBalance; usdt: AssetBalance } } | null = null;
  private fee: { key: string; v: bigint | 'failed' } | null = null;
  private feeInFlight: string | null = null;
  private crossCheck: CrossCheckRun | null = null;
  private crossCheckAt = -Infinity;
  private crossCheckInFlight: Promise<void> | null = null;
  private readingHead: object | null = null;
  private queuedForm: PoolForm | null = null;
  /** The over-the-balance block of the last full check and the form it checked (issue 330). */
  private balanceBlock: { form: PoolForm; issue: PoolIssue } | null = null;
  private reviewSeq = 0;
  private review: PoolReviewState | null = null;
  /** While confirm runs: the head it pinned. A read of that block or a later one counts as fresh. */
  private confirmAt: Head | null = null;
  private headAtMs = 0;
  private monoNow(): number { return this.d.mono ? this.d.mono() : this.d.now(); }
  private tx: PoolTxView | null = null;
  private verifying: string | null = null;
  /** The transaction in flight: its lifecycle input and its by-hash check (audit MON-7). */
  private live: { id: string; event(e: TxEvent): void; settle(): void } | null = null;
  /** The newest head number seen, and the one at the last by-hash check: an unknown outcome is checked again every SETTLE_EVERY_BLOCKS. */
  private seenHead = 0;
  private settleHead = 0;
  private notice: PoolNotice = null;
  private selfCheckProblems: string[] | null = null;
  private unsubs: Array<() => void> = [];
  private stopped = false;
  private active: boolean;

  constructor(d: PoolControllerDeps) {
    this.d = d;
    this.active = d.startActive ?? true;
    this.conn = d.session.state();
    this.form = { tab: 'add', side: 'PDEX', text: '', percent: null, sharesText: '', preset: d.net.limits.protectionDefaultBps, custom: '' };
    this.snap = this.derive();
  }

  // ---- React glue -------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = (): PoolSnapshot => this.snap;

  private emit(): void {
    this.snap = this.derive();
    // A form edit or a newly blocking issue cancels the click, even if it later clears.
    if (this.snap.reviewWait !== 'checking') this.queuedForm = null;
    for (const cb of this.listeners) { try { cb(); } catch { /* ignore */ } }
  }

  start(): void {
    this.stopped = false;
    const s = this.d.session;
    this.unsubs.push(s.onState((c) => { const was = this.conn; this.conn = c; this.followConnection(was, c); this.emit(); }));
    this.unsubs.push(s.onRuntimeChange(() => {
      this.fee = null;
      if (this.review || this.queuedForm) { this.review = null; this.queuedForm = null; this.notice = 'conn.upgraded'; }
      void this.runSelfCheck();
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
  }

  // ---- inputs -------------------------------------------------------------
  setAccount(a: SwapAccount | null): void {
    const prev = this.account?.address ?? null;
    const prevSource = this.account?.source;
    this.account = a;
    // Another extension for the same key was not checked in the open review; a fresh signer object
    // from the same extension is not a change.
    if ((a?.address ?? null) !== prev || a?.source !== prevSource) {
      if (this.review || this.queuedForm) this.notice = 'swap.accountChanged';
      this.queuedForm = null;
      this.review = null;
      this.balanceBlock = null;
      this.fee = null;
      this.balanceSeq++;
      this.balances = null;
      if (this.head) void this.refreshAtHead(this.head);
    }
    this.emit();
  }

  /** Status can expire while the picker is open without a new head. */
  walletStepReady(tab: PoolTab): boolean {
    this.emit();
    const s = this.snap;
    const issues = tab === 'add' ? s.add.issues : s.remove.issues;
    return tab === s.form.tab && issues[0]?.code === 'connect';
  }

  setTab(tab: PoolTab): void {
    if (tab === this.form.tab) return;
    this.form = { ...this.form, tab };
    this.review = null;
    this.notice = null;
    this.emit();
    void this.maybeEstimateFee();
  }

  /** Typing in either deposit field: that side becomes the typed one, the other follows the pool ratio. */
  setAddText(side: PoolSide, text: string): void {
    this.form = { ...this.form, side, text };
    this.review = null;
    this.notice = null;
    this.emit();
    void this.maybeEstimateFee();
  }

  setPercent(percent: number): void {
    this.form = { ...this.form, percent, sharesText: '' };
    this.review = null;
    this.notice = null;
    this.emit();
    void this.maybeEstimateFee();
  }

  setSharesText(text: string): void {
    this.form = { ...this.form, percent: null, sharesText: text };
    this.review = null;
    this.notice = null;
    this.emit();
    void this.maybeEstimateFee();
  }

  setPreset(bps: number): void { this.form = { ...this.form, preset: bps, custom: '' }; this.review = null; this.emit(); }
  setCustom(text: string): void { this.form = { ...this.form, preset: null, custom: text }; this.review = null; this.emit(); }

  /** Max on a deposit field: the largest amount both balances cover (one rule with the pre-flight). */
  useMax(side: PoolSide): void {
    const max = this.snap.add.max[side];
    if (max === null) return;
    this.setAddText(side, toDecimalString(max, this.decimals(side)));
  }

  dismissNotice(): void { this.notice = null; this.emit(); }

  /** The Pool page is on screen (or not). Showing it reads the pool at the current head at once. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (!on) this.cancelQueuedReview();
    if (on && this.head) { void this.refreshAtHead(this.head); this.emit(); }
  }

  // ---- review and approval -----------------------------------------------
  openReview(): void {
    const s = this.snap;
    if (s.reviewWait) {
      this.queuedForm = this.form;
      this.notice = null;
      this.emit();
      return;
    }
    const check = s.form.tab === 'add' ? s.add : s.remove;
    if (check.issues.length > 0 || !check.plan || !this.account) return;
    try {
      this.review = this.buildReviewState(check.plan, null);
      this.notice = null;
    } catch {
      // A required figure is missing: refuse plainly, nothing is sent.
      this.review = null;
      this.notice = 'action.refused';
    }
    this.emit();
  }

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
      // Fresh reads (mandatory): pool and position at ONE block, the head when
      // Confirm was pressed, then the cross-check and balances. A head that
      // lands meanwhile does not void that read: it is one consistent block, the
      // reviewed limits are checked against it below, and the chain enforces
      // the same limits at inclusion. A read of a later block that lands first
      // is as good.
      const pinned = must(this.head, 'head'); // An enabled review requires a head; heads are never cleared.
      // A head stream that has gone quiet would pin the same old block for every press: say so, read nothing.
      if (headStalled(this.headAtMs, this.monoNow(), this.d.session.blockTimeMs())) { this.review = { ...r, checking: false, notice: 'notConfirmedStalled' }; this.emit(); return; }
      this.confirmAt = pinned;
      const own = await this.readPool(pinned).catch(() => false);
      const read = own || (!!this.read && this.read.address === account.address && this.read.head.number > pinned.number);
      await this.runCrossCheck(true);
      if (!stillThisReview()) return; // A cancelled check must not claim the next balance read.
      const balancesRead = await this.refreshBalances(true);
      if (!stillThisReview()) return; // cancelled meanwhile, or another review is open now
      // Nothing is sent on a guess. A read that could not be made keeps the
      // review open and says so; Confirm reads everything again.
      if (!read || !balancesRead) { this.review = { ...r, checking: false, notice: confirmFailure(read, balancesRead) }; this.emit(); return; }
      this.snap = this.derive();
      const s = this.snap;
      const check = r.plan.kind === 'add' ? s.add : s.remove;
      // Any issue (a missing pool, a figure not yet known) closes the review; the page shows it.
      if (check.issues.length > 0) { this.review = null; this.emit(); return; }
      const state = must(s.state, 'pool state'); // No issue means the pool was read.
      const plan = check.plan as LiquidityPlan;
      // The reviewed call no longer fits what is held or the balances: new figures, said so.
      if (!this.reviewedPlanFits(r.plan)) { this.review = this.buildReviewState(plan, 'wouldFail'); this.emit(); return; }
      if (s.integrity?.review && !r.deviationShown) {
        this.review = this.buildReviewState(plan, 'changed');
        this.emit();
        return;
      }
      const decision = poolPresign(r.plan, state, this.minBalances(), this.d.net.limits.reconfirmIfWorseBps);
      if (decision.action === 'reReview') {
        this.review = this.buildReviewState(plan, decision.reason);
        this.emit();
        return;
      }
      // New deposits ask the status file again right before the wallet opens (fail closed).
      const statusReady = r.plan.kind === 'add' && this.d.refreshStatus ? await this.d.refreshStatus().catch(() => false) : true;
      if (!stillThisReview()) return;
      if (r.plan.kind === 'add' && (!statusReady || !this.d.statusAllowsAdd())) { this.review = null; this.emit(); return; }
      this.startTx(r, account);
    } catch {
      // An invariant failed (a required figure is missing): refuse, never send on a guess.
      this.review = null;
      this.notice = 'action.refused';
      this.emit();
    } finally {
      this.confirmAt = null;
      this.emit(); // figures read at the pinned head are one block old again once the head moved on
    }
  }

  resetTx(): void {
    if (this.tx && !isTerminal(this.tx.state) && this.tx.state.name !== 'inBlock' && this.tx.state.name !== 'unconfirmed') return;
    this.tx = null;
    this.form = { ...this.form, text: '', percent: null, sharesText: '' };
    this.emit();
  }

  // ---- internals ----------------------------------------------------------
  private decimals(a: PoolSide): number {
    return a === 'PDEX' ? this.d.net.assets.PDEX.decimals : (this.d.net.assets.USDT?.decimals ?? 0);
  }

  private pair(): [AssetKindJson, AssetKindJson] {
    return [this.d.net.assets.PDEX.kind, this.d.net.assets.USDT?.kind ?? 'Native'];
  }

  private minBalances(): { PDEX: bigint; USDT: bigint } {
    return { PDEX: this.d.net.assets.PDEX.minBalance, USDT: this.d.net.assets.USDT?.minBalance ?? 1n };
  }

  private protection(): { bps: number; customError: string | null } {
    return effectiveProtection({ preset: this.form.preset, custom: this.form.custom }, this.d.net.limits);
  }

  private onHead(h: Head): void {
    if (this.head && h.number < this.head.number) return;
    this.head = h;
    this.headAtMs = this.monoNow();
    this.settleOnHead(h.number);
    if (this.active) void this.refreshAtHead(h);
    this.emit(); // the shown figures may now be one block old: "Updating"
  }

  /** Finish a click once the current read has settled. Never build from the previous snapshot. */
  private finishRead(ok: boolean): void {
    if (ok && this.notice === 'review.readFailed') this.notice = null;
    if (this.queuedForm) {
      if (!ok) this.notice = 'review.readFailed';
      this.queuedForm = null;
      this.snap = this.derive();
      if (ok && (this.form.tab === 'add' ? this.snap.add : this.snap.remove).issues.length === 0) { this.openReview(); return; }
    }
    this.emit();
  }

  private async refreshAtHead(h: Head): Promise<void> {
    // Leaving and returning to Pool can start a second read at the very same head.
    const request = this.readingHead = {};
    void this.maybeCrossCheck();
    const [read, balances] = await Promise.all([this.readPool(h, request).catch(() => false), this.refreshBalances()]);
    if (this.stopped || this.readingHead !== request) return;
    this.readingHead = null;
    this.finishRead(read && balances);
    void this.maybeEstimateFee();
  }

  /**
   * Pool, supply and the account's shares at one head. Kept unless a read of
   * a later head already landed, or the account changed meanwhile; true when kept.
   */
  private async readPool(h: Head, request?: object): Promise<boolean> {
    const address = this.account?.address ?? null;
    const r = await this.d.session.poolState(h, address);
    if (this.stopped || (request && this.readingHead !== request) || (this.account?.address ?? null) !== address) return false;
    if (this.read && this.read.address === address && this.read.head.number > h.number) return false;
    let pool: PoolReadAt['pool'];
    let state: PoolState | null = null;
    if (r.reserves === 'none' || r.lpSupply === null) pool = 'none';
    else {
      state = { reservePdex: r.reserves[0], reserveUsdt: r.reserves[1], lpSupply: r.lpSupply };
      pool = state.reservePdex === 0n || state.reserveUsdt === 0n || state.lpSupply === 0n ? 'empty' : 'ok';
    }
    this.read = { head: h, address, pool, state, held: r.held };
    this.emit();
    return true;
  }

  /** The position in the block that included the change itself (J4 step 5: "You now hold X% of the pool"). */
  private async readAfter(id: string, blockHash: string, address: string, number: number): Promise<void> {
    const r = await this.d.session.poolState({ number, hash: blockHash }, address).catch(() => null);
    if (this.stopped || !r || !this.tx || this.tx.record.id !== id || r.reserves === 'none' || r.lpSupply === null || r.held === null) return;
    const after = positionOf(r.held, { reservePdex: r.reserves[0], reserveUsdt: r.reserves[1], lpSupply: r.lpSupply });
    this.tx = { ...this.tx, after };
    this.emit();
  }

  private txWentThrough(): boolean {
    const t = this.tx;
    return !!t && (t.state.name === 'inBlock' || t.state.name === 'finalized' || (t.state.name === 'unconfirmed' && t.state.note === undefined));
  }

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
    return `${this.account.address}:${this.form.tab}:${this.d.session.capabilities().specVersion}`;
  }

  /** The fee estimate failed: ask again now (also tried at every new block). A good fee is kept. */
  retryFee(): void { void this.maybeEstimateFee(); }

  private async maybeEstimateFee(): Promise<void> {
    const key = this.feeKey();
    const plan = this.form.tab === 'add' ? this.snap.add.plan : this.snap.remove.plan;
    if (!key || !plan || !this.account || this.feeInFlight === key) return;
    if (this.fee && this.fee.key === key && this.fee.v !== 'failed') return;
    this.feeInFlight = key;
    const v = await this.d.session.estimateFee(plan, this.account.address).catch(() => 'failed' as const);
    this.feeInFlight = null;
    if (this.stopped || key !== this.feeKey()) return;
    this.fee = { key, v };
    this.emit();
  }

  private async maybeCrossCheck(): Promise<void> {
    if (this.d.now() - this.crossCheckAt < CROSS_CHECK_EVERY_MS) return;
    await this.runCrossCheck();
  }

  private async runCrossCheck(forceNew = false): Promise<void> {
    if (this.crossCheckInFlight) {
      if (!forceNew) return this.crossCheckInFlight;
      await this.crossCheckInFlight;
    }
    this.crossCheckInFlight = (async () => {
      const run = await this.d.session.crossCheck().catch(() => null);
      this.crossCheckInFlight = null;
      if (this.stopped || !run) return;
      this.crossCheck = run;
      this.crossCheckAt = this.d.now();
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

  private integrityFor(state: PoolState | null, at: Head | null): IntegrityVerdict | null {
    if (!this.crossCheck || !state || !at) return null;
    const ref = this.crossCheck.reference;
    const dev = quoteDeviationBps([state.reservePdex, state.reserveUsdt], ref?.reserves ?? null);
    return integrityVerdict({
      consistency: 'match', crossCheck: this.crossCheck.result, deviationBps: dev, storedDeviationBps: null,
      referenceAgeBlocks: ref ? at.number - ref.number : null,
    }, this.d.net.limits);
  }

  /** The reviewed call itself still fits the fresh balances and holding (the form's plan may differ by rounding). */
  private reviewedPlanFits(plan: LiquidityPlan): boolean {
    if (plan.kind === 'remove') return this.read?.held !== null && this.read?.held !== undefined && plan.shares <= this.read.held;
    const balances = this.currentBalances();
    const fee = this.currentFee();
    const room = addRoom({ balances, fee, feeBufferBps: this.d.net.limits.feeBufferBps, minBalances: this.minBalances() });
    return !!room && plan.pdexDesired <= room.pdex && plan.usdtDesired <= room.usdt;
  }

  private currentBalances(): { native: NativeBalance; usdt: AssetBalance } | null {
    return this.balances && this.account && this.balances.address === this.account.address ? this.balances.v : null;
  }

  private currentFee(): bigint | null | 'failed' {
    const key = this.feeKey();
    return this.fee && this.fee.key === key ? this.fee.v : null;
  }

  private buildReviewState(plan: LiquidityPlan, notice: PoolReviewState['notice']): PoolReviewState {
    const call = this.d.session.describe(plan);
    // Both callers have passed preflight: the pool state and numeric fee are known. Checked anyway.
    const fee = mustAmount(this.currentFee(), 'fee');
    const read = must(this.read, 'pool read');
    // The same head may still have a read for a different wallet. Use the
    // holding matched to the current account by the preflight snapshot.
    const held = this.snap.held;
    const integrity = this.integrityFor(read.state, read.head);
    return {
      id: ++this.reviewSeq, plan, call, fee, held: held ?? 0n,
      shareAfterBps: plan.kind === 'add' && read.state && held !== null ? shareAfterBps(held, plan.expectedShares, read.state.lpSupply) : null,
      protectionBps: this.protection().bps,
      deviationShown: !!integrity?.review, deviationBps: integrity?.review ? integrity.shownDeviationBps : null,
      singleSource: !!integrity?.singleSource, notice, checking: false,
    };
  }

  private startTx(r: PoolReviewState, account: SwapAccount): void {
    const now = this.d.now();
    const id = this.d.randomId();
    const p = r.plan;
    const kind = p.kind === 'add' ? 'poolAdd' as const : 'poolRemove' as const;
    const amounts: Record<string, string> = p.kind === 'add'
      ? { pdex: p.expectedPdex.toString(), usdt: p.expectedUsdt.toString(), pdexMin: p.pdexMin.toString(), usdtMin: p.usdtMin.toString(), shares: p.expectedShares.toString() }
      : { shares: p.shares.toString(), pdex: p.expectedPdex.toString(), usdt: p.expectedUsdt.toString(), pdexMin: p.pdexMin.toString(), usdtMin: p.usdtMin.toString() };
    amounts.fee = must(r.fee, 'fee').toString();
    const record: ActivityRecord = {
      v: 1, id, network: this.d.net.id, account: account.address, kind, createdMs: now, updatedMs: now,
      state: 'built', legs: [{ chain: 'polkadex', kind, state: 'built' }], amounts,
      appCommit: this.d.appCommit, supportCode: supportCodeOf(undefined, id),
    };
    this.tx = { state: initialTx(), retracted: false, record, plan: p, result: null, feePaid: null, after: null };
    this.review = null;
    this.save(this.tx.record);
    const requested = { kind: p.kind, pair: p.pair, lpTokenId: this.d.net.pool.lpTokenId };
    const withResult = (t: PoolTxView, result: PoolResult): PoolTxView => {
      const amounts2 = { ...t.record.amounts };
      if (result.kind === 'amounts') {
        amounts2.pdexActual = result.pdex.toString();
        amounts2.usdtActual = result.usdt.toString();
        amounts2.sharesActual = result.shares.toString();
      }
      return { ...t, result, record: { ...t.record, amounts: amounts2 } };
    };
    const update = (fn: (t: PoolTxView) => PoolTxView): void => {
      if (!this.tx || this.tx.record.id !== id) return;
      const before = this.txWentThrough();
      this.tx = fn(this.tx);
      const { note: _old, ...leg0 } = this.tx.record.legs[0];
      const note = this.tx.state.note;
      this.tx = { ...this.tx, record: { ...this.tx.record, updatedMs: this.d.now(), state: this.tx.state.name, legs: [{ ...leg0, state: this.tx.state.name, ...(note ? { note } : {}) }] } };
      this.save(this.tx.record);
      this.emit();
      // Gone through: read the position in the including block, and the screen again now (FR-P2).
      if (!before && this.txWentThrough()) {
        const at = this.tx.state.blockHash;
        // Submission required a head and heads are never cleared; checked anyway,
        // and without one the follow-up reads are skipped rather than thrown.
        const head = this.head;
        if (head) {
          if (at) void this.readAfter(id, at, this.tx.record.account, head.number);
          void this.refreshAtHead(head);
        }
      }
      if (this.tx.state.name === 'unconfirmed' && (this.tx.state.note === 'outcomeUnknown' || this.tx.state.note === 'sendUnknown' || this.tx.state.note === 'expiryCheck')) void this.settleByHash(id, update, requested, withResult);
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
    this.live = { id, event, settle: () => { void this.settleByHash(id, update, requested, withResult); } };
    try {
      this.d.session.send(p, r.call.callHex, account, {
        beforeWallet: () => {
          if (this.stopped) refusal = APPROVAL_INVALID;
          else if (this.account?.address !== account.address || this.account.source !== account.source) refusal = APPROVAL_ACCOUNT;
          else if (p.kind === 'add' && trialRefusal(this.d.net.trial, account.address, null)) refusal = APPROVAL_INVALID;
          else if (p.kind === 'add' && !this.d.statusAllowsAdd()) refusal = statusRefusal(this.d.hasRecentStatus);
          if (refusal) throw new Error('Cancelled before wallet approval');
        },
        onWalletRequest: () => { walletRequested = true; },
        emit: event,
        onSentBlock: (n) => update((t) => ({ ...t, record: { ...t.record, legs: [{ ...t.record.legs[0], sentBlock: n }] } })),
        onTxHash: (hash) => update((t) => isTxReference(hash)
          ? { ...t, record: { ...t.record, supportCode: supportCodeOf(hash, id), legs: [{ ...t.record.legs[0], txHash: hash }] } }
          : t),
        onIncluded: (info) => update((t) => {
          const fee = readFeePaid(info.events);
          const t2 = withResult(t, poolResult(requested, readLiquidity(info.events)));
          if (!fee) return t2;
          return { ...t2, feePaid: fee.fee, record: { ...t2.record, amounts: { ...t2.record.amounts, feePaid: fee.fee.toString() } } };
        }),
      });
    } catch (e) {
      if (e instanceof CallChangedError) { this.tx = null; this.notice = 'swap.callChanged'; this.emit(); return; }
      update((t) => {
        const state = txStep(t.state, { type: 'thrown', failure: { code: 'pool.Other' } });
        const leg = { ...t.record.legs[0], error: { code: 'pool.Other', copyKey: mapFailureCode('pool.Other').main } };
        return { ...t, state, record: { ...t.record, legs: [leg] } };
      });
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

  private async settleByHash(
    id: string, update: (fn: (t: PoolTxView) => PoolTxView) => void,
    requested: Parameters<typeof poolResult>[0], withResult: (t: PoolTxView, r: PoolResult) => PoolTxView,
  ): Promise<void> {
    const leg = this.tx?.record.legs[0];
    if (!leg?.txHash || leg.sentBlock === undefined || this.verifying === id) return;
    this.verifying = id;
    this.settleHead = this.seenHead;
    const v = await this.d.session.verify(leg.txHash, leg.sentBlock).catch(() => null);
    this.verifying = null;
    if (this.stopped || !v) return;
    if (!v.found) {
      // Conclusively in no final block of its window: the lifecycle rules decide (audit MON-7).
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
      const t2 = v.liquidity ? withResult(t, poolResult(requested, v.liquidity)) : t;
      const amounts = { ...t2.record.amounts };
      if (v.feePaid !== null) amounts.feePaid = v.feePaid.toString();
      const leg2 = { ...t2.record.legs[0], blockHash: v.blockHash, blockNumber: v.blockNumber, ...(err ? { error: err } : {}) };
      return { ...t2, state, feePaid: v.feePaid ?? t2.feePaid, record: { ...t2.record, amounts, legs: [leg2] } };
    });
  }

  private save(record: ActivityRecord): void {
    if (!this.d.activity.upsert(record)) this.notice = 'activity.notSaved';
  }

  private derive(): PoolSnapshot {
    const f = this.form;
    const net = this.d.net;
    const p = this.protection();
    const read = this.read && this.read.address === (this.account?.address ?? null) ? this.read : (this.read ? { ...this.read, held: null } : null);
    const state = read?.state ?? null;
    const pool: PoolSnapshot['pool'] = read ? read.pool : 'unknown';
    // Fresh: read at the current head, or (while confirm runs) at the head it pinned or later.
    const fresh = !!read && !!this.head && (!this.readingHead || !!this.review) && (read.head.hash === this.head.hash || (this.confirmAt !== null && read.head.number >= this.confirmAt.number));
    const balances = this.currentBalances();
    const fee = this.currentFee();
    const integrity = this.integrityFor(state, read?.head ?? null);
    const selfOk = this.selfCheckProblems === null || this.selfCheckProblems.length === 0;
    const signing = this.d.session.capabilities().signing;
    const caps = this.d.session.capabilities();
    const base: PoolContext = {
      lookOnly: this.d.lookOnly === true,
      configOk: this.d.configOk && selfOk,
      approvalsAllowed: this.d.approvalsAllowed,
      signingIssue: signing.ok ? null : signing.reason,
      poolCapability: caps.pool.ok && net.features.pool && net.pool.lpTokenId !== null,
      connection: this.conn,
      pool, state, fresh,
      protection: { bps: p.bps, valid: p.customError === null },
      account: this.account?.address ?? null,
      recipientValid: this.account ? checkSs58(this.account.address, this.d.hash).ok : false,
      integrity, balances,
      minBalances: this.minBalances(),
      fee,
      feeBufferBps: net.limits.feeBufferBps,
      pair: this.pair(),
      maxConsumers: this.d.session.maxConsumers(),
      trial: net.trial,
    };
    const amount: ParseResult = parseAmount(f.text, this.decimals(f.side));
    const add = preflightAdd({ ...base, held: read?.held ?? null, statusAllows: this.d.statusAllowsAdd(), countryStop: this.d.countryStop?.() ?? null, side: f.side, amount, typedDecimals: this.decimals(f.side) });
    const request: RemoveRequest = f.percent !== null ? { kind: 'percent', percent: f.percent } : { kind: 'exact', amount: parseAmount(f.sharesText, 0) };
    const remove = preflightRemove({ ...base, held: read?.held ?? null, request });
    // A block re-read makes the pool "Updating" for a moment (issue 330).
    // Meanwhile the over-the-balance block that the last full check found for
    // this form stays, so the error and the disabled button hold and no press
    // is queued. Each full check replaces it, and another form or account drops it.
    const shown = f.tab === 'add' ? add.issues : remove.issues;
    const first = shown[0];
    if (fresh) this.balanceBlock = first && OVER_BALANCE.includes(first.code) ? { form: f, issue: first } : null;
    else if (first?.code === 'updating' && this.balanceBlock?.form === f) shown[0] = this.balanceBlock.issue;
    const held = read?.held ?? null;
    const position = state && held !== null && pool === 'ok' ? positionOf(held, state) : null;
    const r = this.review;
    // While the review is open a new head makes the read one block old; that
    // alone must not disable the button, because confirm() reads again first.
    const issues = r ? (r.plan.kind === 'add' ? add.issues : remove.issues) : [];
    const waitingOnly = issues.every((i) => i.code === 'updating');
    const canWait = !this.stopped && !r && !!this.account && this.readingHead !== null && (f.tab === 'add' ? add : remove).issues.every(i => i.code === 'updating');
    const reviewWait = canWait ? (this.queuedForm === f ? 'checking' : 'available') : null;
    const confirmEnabled = !!r && !r.checking && waitingOnly;
    return {
      conn: this.conn, head: this.head, form: f, account: this.account?.address ?? null,
      protectionBps: p.bps, protectionError: p.customError, pool, state, fresh, held, position,
      balances, fee, crossCheck: this.crossCheck, integrity, add, remove,
      review: r, reviewWait, confirmEnabled, tx: this.tx, notice: this.notice, selfCheckProblems: this.selfCheckProblems,
    };
  }
}
