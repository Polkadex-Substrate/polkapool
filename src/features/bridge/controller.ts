import { journeyKey, deliveryWindowElapsed, movesKey, readStoredMoves } from './shared.ts';
import { keepUnreadable, reasonOf, type NewUnreadableRow } from '../../core/storage/unreadable.ts';
import { bridgeContracts, walletToken } from '../../config/bridge.ts';
import type { AssetKey, PolkadexNetworkConfig } from '../../config/networks.ts';
import { checkSs58, type Blake2b512 } from '../../core/encoding/ss58.ts';
import { parseAmount } from '../../core/amounts/parse.ts';
import { spendableAsset, spendableNative } from '../../core/amounts/balances.ts';
import { bridgeBudget, convertAmount, pdexLacking, roundDownForDestination, smallestMove } from '../../core/bridge/amount.ts';
import { toDecimalString } from '../../core/amounts/format.ts';
import { capVerdict } from '../../core/bridge/caps.ts';
import { percentText, symbolOf } from '../swap/format.ts';
import type { ChainSession } from '../../chain/swapSession.ts';
import { address } from '../../bridge/abi.ts';
import { evmAddressProblem, evmRecipient20, evmRecipientProblem } from '../../core/bridge/evmAddress.ts';
import type { MovePlan, Route, SourceResult } from '../../bridge/polkadex.ts';
import type { Head, SendHandlers } from '../../chain/swapSession.ts';
import type { CrossCheckRun } from '../../chain/crossCheck.ts';
import { planSwap, type SwapPlan } from '../../chain/swapTx.ts';
import { APPROVAL_ACCOUNT, APPROVAL_INVALID, statusRefusal, UNKNOWN_EXTENSION, type UserError } from '../../core/errors/polkadexErrors.ts';
import { planSell, sellLeftover } from '../../core/bridge/sell.ts';
import { minReceived } from '../../core/amm/protection.ts';
import { integrityVerdict, quoteDeviationBps, toPoolOrder } from '../../core/quotes/integrity.ts';
import { impactLevel } from '../../config/limits.ts';
import { EvmBridge, SubmissionNotStarted, type Eip1193, type EvmNonce, type EvmQuote, type EvmTransaction } from '../../bridge/evm.ts';
import type { SwapAccount, SwapSnapshot, StorageLike } from '../swap/controller.ts';
import { encodeMoves, finalMove, MOVE_HISTORY_CAP, parseMoves, pinMismatch, trimMoves } from './history.ts';
import { JOURNEY_MAX, readJourney, type SwapCheckpoint } from './journey.ts';
import { ensureChain } from '../../wallets/eip6963.ts';
import type { RouteKind } from './route.ts';
import { isTxReference } from '../../core/tx/reference.ts';

export type Direction = 'in' | 'out';
/** A read outcome, separate from the saved transfer state. Busy/unavailable do not imply a network read. */
export type MoveCheckResult = 'pending' | 'complete' | 'error' | 'busy' | 'unavailable';
export interface MoveForm { direction: Direction; asset: AssetKey; text: string; recipient: string }
export interface MoveReview {
  form: MoveForm; route: Route; sender: string; recipient: string; amount: bigint; received: bigint;
  tokenFee: bigint; networkFee: bigint; deliveryFee: bigint; callHex: string; plan: MovePlan | null;
  evm: EvmQuote | null; created: number;
  /** The Ethereum token contract of this move (NFR-12: shown in the review details). */
  token: string;
  /** What was typed, in sending units; differs from `amount` when an outbound amount was rounded down (FR-B10). */
  typed: bigint;
  /** The issuer block list answer for the Ethereum address of this move; a listed address never reaches a review. */
  blockList: 'clear' | 'notChecked';
  /** Remaining shared capacity in destination units at review time only. */
  dailyLeft?: bigint;
  /** PDEX the receiving wallet still needs before it can use the USDT that arrives (DECISIONS 312); null when it has enough. */
  pdexLacking?: bigint | null;
  /** The app's advisory cap for this direction and token (FR-B8), Polkadex base units; null = none. */
  cap: bigint | null;
  /** The delivery window that goes into the call; after it the transfer expires. */
  timeoutSeconds: number;
  /** Set when this is the one-approval sell (FR-R4): the swap half of the batch and what stays behind. */
  sell?: SellReview;
  /**
   * The recipient is not a connected wallet and must be confirmed: a pasted
   * Polkadex address (J7), or an Ethereum address typed for a move out or a
   * sell that is not the connected Ethereum wallet (J2 step 3).
   */
  pasted: boolean;
}
export interface SellReview {
  /** PDEX sold (exact in). */
  amountIn: bigint;
  quoteOut: bigint;
  minOut: bigint;
  /** USDT that stays on Polkadex at the quoted price. */
  leftover: bigint;
  impactBps: number;
  protectionBps: number;
  swap: SwapPlan;
}
/** What a sell record keeps: the reviewed figures, and the executed ones once read from the finalized events. */
export interface SellFacts {
  amountIn: string; minOut: string; quoteOut: string; tokenFee: string;
  actualOut: string | null; leftover: string | null;
}
export interface MoveRecord {
  id: string; network: string; form: MoveForm; sender: string; recipient: string;
  amount: string; received: string; route: Route; created: number; firstBlock: number;
  hash: string | null; commitment: string | null; evmTx: EvmTransaction | null; callHex: string;
  approval: boolean; state: 'unknown' | 'source' | 'delivery' | 'delivered' | 'approved' | 'failed' | 'unreadable';
  /** The reviewed duration, not a proven on-chain expiry. Absent on older records; null for token approvals. */
  timeoutSeconds?: number | null;
  /** Local only: the swap following this delivery already finished. */
  swapCompleted?: true;
  /** One-approval sell records only (FR-R4). */
  sell?: SellFacts | null;
  /**
   * With state 'failed' only: 'notSent' when it never reached the network, so
   * nothing was spent (audit MON-9); 'cancelled' when a different transaction
   * from the Ethereum wallet used its nonce, so it can never be sent (audit MON-10).
   */
  ended?: 'notSent' | 'cancelled';
  /** With state 'unreadable' only: the final Polkadex block that holds the sending transaction (audit MON-12). */
  sourceBlock?: number;
  /** Final Polkadex inclusion for explorer links. Separate from the unreadable-only recovery field. */
  finalSource?: { hash: string; block: number };
  /**
   * The reference was typed in by the person and verified (audit UI-2,
   * DECISIONS 204); it can be changed until the sending network confirms.
   */
  entered?: boolean;
  /** Moves in only: the sender's nonce of the Ethereum transaction, read once after sending (audit MON-10). */
  evmNonce?: EvmNonce;
  /**
   * Moves in only: a final transaction used the nonce without the saved
   * reference (audit MON-10). `by` is the transaction that did (the followed
   * one when sped up, the other one when cancelled), null when not found yet.
   */
  replacement?: { original: string; by: string | null };
}
export interface MoveSnapshot {
  form: MoveForm; evmAccount: string | null; account: string | null; review: MoveReview | null;
  /** The Ethereum wallet's name as the picker showed it ('' for an unnamed browser wallet). */
  evmWallet: string | null;
  /** The connected Ethereum wallet moved to another network; nothing can be reviewed until it is back. */
  evmWrongChain: boolean;
  /** Display only. A connection or a manual network switch is waiting on the Ethereum wallet. */
  walletPending: boolean;
  busy: boolean; error: string | null;
  /** Counts every error that is set, so the same message arriving twice is a new alert and is announced again. */
  errorSeq: number;
  record: MoveRecord | null; history: MoveRecord[]; saved: boolean;
  /** History persistence is independent of the staged swap checkpoint. `saved` requires both. */
  historySaved: boolean;
  /** Persistence of the staged swap's recovery details, independent of move history. */
  journeySaved: boolean;
  /**
   * False when saved rows this build cannot read could not be set aside at start
   * (full or unreadable storage). The move and journey keys are then never written,
   * so those rows are not lost (review N1 fix check, DECISIONS 126).
   */
  unreadableKept: boolean;
  /** Values for the error line (the smallest amount, a limit); cleared whenever the error changes. */
  errorVars: Record<string, string> | null;
  workspace: { stage: 'move' | 'localIn' | 'localOut'; outAsset: AssetKey | null; swapFirst: boolean; route: RouteKind | null };
  /** J7: a Polkadex address pasted for moving in when no Polkadex wallet is connected. */
  pastedRecipient: string;
  /** The user ticked "this is my address" for the open review; any other review clears it. */
  recipientConfirmed: boolean;
  /** When the current guided route was opened (records started before it belong to an earlier journey). */
  routeSince: number;
  stagedReview: boolean; finalizedSwapId: string | null;
  checkpoint: SwapCheckpoint | null; recovered: bigint | null; checkpointFailed: boolean;
  /**
   * Saved moves still in progress that have not been read from the networks in
   * this visit (audit UI-3): their saved state is not presented as current.
   */
  unchecked: readonly string[];
}
/**
 * How far along a move is; a read never saves a lower stage (audit MON-18).
 * `unreadable` is absence of knowledge, not a result: a known delivery
 * reference ranks above it, in a read and in a two-tab merge (review S2 M3, L1).
 */
const STAGE: Readonly<Record<MoveRecord['state'], number>> = Object.freeze({ unknown: 0, source: 1, unreadable: 2, delivery: 3, delivered: 4, approved: 4, failed: 4 });
/**
 * A move with no reference yet, or with a typed-in one the sending network
 * has not confirmed, takes a typed reference (audit UI-2).
 */
const referenceOpen = (r: MoveRecord): boolean => (!r.hash && r.state === 'unknown')
  || ((r.entered === true || r.replacement?.by === null) && r.state === 'source' && !r.commitment);
/**
 * How long after sending a move in may stay unknown to the Ethereum node before
 * its reference form opens (review S2 M4, DECISIONS 210).
 */
export const REFERENCE_UNSEEN_MS = 15 * 60_000;
/** How many saved moves the reload pass reads at a time (audit UI-3, MON-8). */
export const MOVE_READERS = 3;
export interface MoveDeps {
  net: Readonly<PolkadexNetworkConfig>; session: ChainSession; evm: EvmBridge; hash: Blake2b512;
  storage: StorageLike | null; now(): number; randomId(): string;
  allowed(direction: Direction): boolean;
  hasRecentStatus?(): boolean;
  refreshStatus?(direction: Direction): Promise<boolean>;
  routeAllowed(direction: Direction): boolean;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
}
/** The leftover from the executed amounts; unknown (null) when the events do not match what was reviewed. */
function settleSell(r: MoveRecord, result: SourceResult): SellFacts {
  const sell = r.sell!;
  if (result.swapOut === undefined || result.sentAmount !== BigInt(r.amount)) return { ...sell, actualOut: null, leftover: null };
  const left = sellLeftover(result.swapOut, result.sentAmount, BigInt(sell.tokenFee));
  return { ...sell, actualOut: result.swapOut.toString(), leftover: left === null ? null : left.toString() };
}
/** A refusal whose copy needs a value (the smallest amount, a limit). */
export class MoveError extends Error {
  readonly vars: Record<string, string>;
  constructor(key: string, vars: Record<string, string>) { super(key); this.name = 'MoveError'; this.vars = vars; }
}
const failure = (e: unknown): string => e instanceof Error && (/^move\.[a-zA-Z]+$/.test(e.message) || e.message === 'runtime.approvalsUnavailable' || e.message === 'runtime.checking' || e.message === 'runtime.updateDelayed') ? e.message : 'move.unavailable';
const failureVars = (e: unknown): Record<string, string> | null => e instanceof MoveError ? e.vars : null;
export { deliveryWindowElapsed };
/**
 * The account an Ethereum wallet hands over: none ('move.evmDisconnected'),
 * not exactly 20 bytes ('move.evmWalletAddress'), else the checked address.
 */
function walletAccount(list: unknown): string {
  const first: unknown = Array.isArray(list) ? list[0] : undefined;
  if (first === undefined) throw new Error('move.evmDisconnected');
  if (evmAddressProblem(first)) throw new Error('move.evmWalletAddress');
  return address(first as string);
}
const confirmKey = (r: MoveReview): string => r.form.direction === 'in' ? 'move.confirmAddress' : 'move.confirmEvmAddress';
/**
 * Saved moves with a reference that are still in progress: read again in this visit before their state is shown as current.
 * A row naming an unpinned token contract is never read (review S1 L2).
 */
const unread = (rows: readonly MoveRecord[], net: Readonly<PolkadexNetworkConfig>): string[] => rows.filter((r) => r.hash && !finalMove(r) && !pinMismatch(r, net)).map((r) => r.id);
const fingerprint = (r: MoveReview): string => JSON.stringify({ ...r, dailyLeft: undefined, pdexLacking: undefined, created: 0, networkFee: 0n, evm: r.evm ? { ...r.evm, gasFee: 0n, approvalGasFee: 0n, nativeBalance: 0n, balance: 0n } : null }, (_, v) => typeof v === 'bigint' ? v.toString() : v);

export class MoveController {
  private d: MoveDeps;
  private account: SwapAccount | null = null;
  // Browser wallets accept named ERC-20 parameters. The local round-trip
  // adapter only handles methods with positional parameters.
  private provider: Eip1193<{
    method: 'wallet_watchAsset';
    params: { type: 'ERC20'; options: { address: string; symbol: string; decimals: number } };
  }> | null = null;
  private version = 0;
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private stopped = true;
  private polling = false;
  private pollLifetime = 0;
  /** A failed initial recovery read must never permit overwriting its unknown contents. */
  readonly journeyReadable: boolean;
  /** Initial load result, retained for this controller's lifetime even if storage later recovers. */
  readonly historyReadable: boolean;
  private offWallet: (() => void) | null = null;
  private offRuntime: (() => void) | null = null;
  private connecting = false;
  /** Saved moves waiting for the reload pass, and how many readers of this lifetime run. */
  private queue: string[] = [];
  private readers = 0;
  /** Finished rows are repaired only when the Activity row asks for its missing explorer position. */
  private repairing = new Set<string>();
  private s: MoveSnapshot;
  // The editable transfer form may be repurposed after Back. The recovery
  // record must always describe the original swap and its matching asset.
  private checkpointForm: MoveForm | null = null;
  /** What the swap screen knows: the head, the price protection and the cross-check (read for the sell). */
  private market: { head: Head | null; protectionBps: number | null; crossCheck: CrossCheckRun | null } = { head: null, protectionBps: null, crossCheck: null };
  constructor(d: MoveDeps) {
    this.d = d;
    this.historyReadable = d.storage !== null;
    this.journeyReadable = d.storage !== null;
    this.s = { form: { direction: 'in', asset: 'PDEX', text: '', recipient: '' }, evmAccount: null, account: null, evmWallet: null, evmWrongChain: false,
      review: null, busy: false, walletPending: false, error: null, errorSeq: 0, errorVars: null, record: null, history: [], saved: true, historySaved: true, journeySaved: true, unreadableKept: true,
      stagedReview: false, finalizedSwapId: null,
      workspace: { stage: 'move', outAsset: null, swapFirst: false, route: null }, checkpoint: null, recovered: null, checkpointFailed: false,
      pastedRecipient: '', recipientConfirmed: false, routeSince: 0, unchecked: [] };
    // Rows this build cannot read are set aside verbatim before anything here can write their key.
    const aside: NewUnreadableRow[] = [];
    try {
      // The newest saved move is the active one, unless it names an unpinned contract (review S1 L2): that one is never tracked.
      const loaded = readStoredMoves(d.storage, d.net), newest = loaded.records[0], r = newest && !newest.swapCompleted && !pinMismatch(newest, d.net) ? newest : undefined;
      aside.push(...loaded.unreadable);
      if (loaded.records.length || loaded.rejected) {
        this.s = { ...this.s, history: loaded.records, unchecked: unread(loaded.records, d.net), ...(r ? { record: r, form: { ...r.form, recipient: '' } } : {}), error: loaded.rejected ? 'move.historyInvalid' : null };
      }
    } catch { this.historyReadable = false; this.s.error = 'move.historyInvalid'; }
    try {
      const raw = d.storage?.getItem(this.journeyKey());
      const journey = raw ? readJourney(raw, d.net, d.hash) : null;
      if (raw && !journey) aside.push({ key: this.journeyKey(), raw, reason: reasonOf(raw, d.net.genesisHash, JOURNEY_MAX) });
      this.checkpointForm = journey?.form ?? null;
      if (journey) this.s = { ...this.s, ...journey, form: { ...journey.form, recipient: '' }, workspace: { stage: journey.checkpoint.sourceMoveId ? 'localIn' : 'localOut', outAsset: journey.checkpoint.to, swapFirst: true, route: null } };
    } catch { this.journeyReadable = false; this.s.journeySaved = false; this.s.saved = false; }
    if (aside.length) {
      try { keepUnreadable(d.storage!, d.net.id, aside, d.now()); }
      catch { this.s = { ...this.s, unreadableKept: false, error: 'move.unreadableNotKept' }; }
    }
  }
  private key() { return movesKey(this.d.net.id); }
  private journeyKey() { return journeyKey(this.d.net.id); }
  getSnapshot = (): MoveSnapshot => this.s;
  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  private update(p: Partial<MoveSnapshot>): void {
    const vars = 'error' in p && !('errorVars' in p) ? { errorVars: null } : {};
    const seq = p.error ? { errorSeq: this.s.errorSeq + 1 } : {};
    // A tick belongs to one review: closing, replacing or clearing it clears the tick.
    const tick = 'review' in p && p.review !== this.s.review && !('recipientConfirmed' in p) ? { recipientConfirmed: false } : {};
    this.s = { ...this.s, ...p, ...vars, ...seq, ...tick }; for (const cb of this.listeners) cb();
  }
  /** The screen's one error: the latest replaces the previous one (UI-7). */
  setError(error: string, vars: Record<string, string> | null = null): void { this.update({ error, errorVars: vars }); }
  clearError(): void { this.update({ error: null }); }
  /**
   * An error caught while only reading a route. An unrecognised one says nothing was sent,
   * which is true because a route check never sends anything (UI-8).
   */
  failRoute(e: unknown): void {
    const known = e instanceof Error && failure(e) === e.message;
    this.update({ error: known ? failure(e) : 'move.routeUnchecked', errorVars: known ? failureVars(e) : null });
  }
  setWorkspace(p: Partial<MoveSnapshot['workspace']>): void { this.update({ workspace: { ...this.s.workspace, ...p } }); }
  /** Requests and open reviews keep their original tracker. A saved swap
   * can be inspected in Across networks, but cannot take a new preset. */
  canChooseRoute(route: RouteKind | null): boolean {
    if (this.s.workspace.route === route) return true;
    if (this.s.busy || this.s.review || this.s.stagedReview || this.pending()) return false;
    const cp = this.s.checkpoint;
    // Only an incoming journey ends with the swap. A successful Sell still
    // has its outbound transfer to review, even after a page reload.
    return !cp || (!!cp.sourceMoveId && (cp.id === this.s.finalizedSwapId || this.s.recovered !== null));
  }
  /** Buy moves USDT in first. Sell swaps PDEX before moving USDT out. */
  startRoute(route: RouteKind | null): void {
    if (this.s.workspace.route === route || !this.canChooseRoute(route)) return;
    if (!route) { this.update({ workspace: { ...this.s.workspace, route }, routeSince: this.d.now() }); return; }
    if (this.s.checkpoint) {
      // A completed Buy stays in Activity. Retire its active receipt along
      // with the checkpoint so another Buy cannot offer the same swap.
      const cp = this.s.checkpoint;
      const receipt = this.s.history.find(row => row.id === cp.sourceMoveId && row.state === 'delivered'
        && row.form.direction === 'in' && row.form.asset === cp.from && row.recipient === cp.account);
      if (receipt) this.record({ ...receipt, swapCompleted: true }, false);
      const record = this.s.record?.swapCompleted ? null : this.s.record;
      this.update({ record, checkpoint: null, recovered: null, checkpointFailed: false });
      this.saveJourney();
    }
    this.version++;
    this.update({ form: { ...this.s.form, direction: route === 'buy' ? 'in' : 'out', asset: 'USDT', text: '' }, review: null, error: null,
      workspace: { stage: 'move', outAsset: null, swapFirst: route === 'sell', route }, routeSince: this.d.now() });
  }
  /** J7: the pasted Polkadex address for moving in without a connected Polkadex wallet. */
  setPastedRecipient(text: string): void {
    if (this.s.busy || this.pending()) return;
    this.version++; this.update({ pastedRecipient: text, review: null, error: null, recipientConfirmed: false });
  }
  confirmRecipient(on: boolean): void { this.update({ recipientConfirmed: on }); }
  private saveJourney(): void {
    let journeySaved = false;
    try {
      if (!this.d.storage || !this.journeyReadable || !this.s.unreadableKept) throw new Error('storage');
      // Empty text is an absent journey to both readers; a null checkpoint
      // inside a JSON object would instead look like an unreadable record.
      this.d.storage.setItem(this.journeyKey(), this.s.checkpoint
        ? JSON.stringify({ network: this.d.net.genesisHash, checkpoint: this.s.checkpoint, form: { ...this.checkpointForm, recipient: '' } }) : '');
      journeySaved = true;
    } catch { /* Preserve the in-memory recovery details and expose the failed save. */ }
    this.update({ journeySaved, saved: this.s.historySaved && journeySaved });
  }
  /** Retries only the latest recovery state, including a cleared checkpoint. Never checks or sends a transaction. */
  retrySaveJourney(): boolean { this.saveJourney(); return this.s.journeySaved; }
  observeSwap(swap: SwapSnapshot): void {
    this.market = { head: swap.head ?? null, protectionBps: swap.protectionError === null && Number.isInteger(swap.protectionBps) ? swap.protectionBps : null, crossCheck: swap.crossCheck ?? null };
    const stagedReview = !!swap.review?.routeAllows;
    if (stagedReview !== this.s.stagedReview) this.update({ stagedReview });
    const tx = swap.tx, old = this.s.checkpoint;
    const incoming = this.s.workspace.stage === 'localIn';
    if (!tx?.staged || (old?.id !== tx.record.id && (this.s.workspace.stage === 'move'
      || (incoming ? tx.from !== this.s.record?.form.asset : tx.to !== this.s.workspace.outAsset)))) return;
    // Audit UI-1: a swap cancelled in the wallet, or refused with no reference,
    // never reached the network. It holds nothing to check: its checkpoint is
    // cleared so the swap form comes back, and none is made for it.
    const state = tx.state?.name, leg = tx.record.legs[0];
    if (state === 'rejected' || ((state === 'invalid' || state === 'dropped') && !leg.txHash)) {
      if (old?.id === tx.record.id) { this.update({ checkpoint: null, recovered: null, checkpointFailed: false }); this.saveJourney(); }
      return;
    }
    const sourceMoveId = incoming ? this.s.record!.id : old?.sourceMoveId;
    const checkpoint: SwapCheckpoint = { id: tx.record.id, account: tx.record.account, from: tx.from, to: tx.to,
      callHex: old?.id === tx.record.id ? old.callHex : this.d.session.describe(tx.plan).callHex, hash: leg.txHash ?? null, firstBlock: leg.sentBlock ?? swap.head?.number ?? 0,
      ...(sourceMoveId ? { sourceMoveId } : {}) };
    if (state === 'finalized' && this.s.finalizedSwapId !== tx.record.id) this.update({ finalizedSwapId: tx.record.id });
    if (JSON.stringify(old) === JSON.stringify(checkpoint)) return;
    if (old?.id !== tx.record.id) this.checkpointForm = this.s.form;
    this.update({ checkpoint, recovered: null, checkpointFailed: false }); this.saveJourney();
  }
  async checkPreviousSwap(): Promise<void> {
    const c = this.s.checkpoint, version = this.version;
    if (!c?.hash || this.s.busy || this.stopped || c.account !== this.s.account) return;
    this.update({ busy: true, recovered: null, checkpointFailed: false, error: null });
    try {
      if (!this.d.session.bridge?.localSwap) throw new Error('move.unavailable');
      const result = await this.d.session.bridge.localSwap(c.hash, c.firstBlock, c.callHex, c.account, c.from, c.to);
      if (version !== this.version || this.stopped || this.s.checkpoint !== c) return;
      // Review S2 M2 (DECISIONS 208): never included in its final sending window, so nothing
      // happened; the checkpoint is cleared and the stage kept, so the swap form comes back.
      if (result.state === 'expired') { this.update({ checkpoint: null, recovered: null, checkpointFailed: false, error: 'move.swapNotIncluded' }); this.saveJourney(); return; }
      this.update({ recovered: result.state === 'complete' ? result.received ?? null : null, checkpointFailed: result.state === 'failed', error: result.state === 'failed' ? 'move.failed' : null });
    } catch (e) { if (version === this.version && !this.stopped) this.update({ error: failure(e) }); }
    finally { this.update({ busy: false }); }
  }
  /**
   * Audit UI-1: a restored swap with no reference is set aside as never sent
   * when the person says so; the stage is kept, so the swap form comes back.
   * Nothing is read or sent. The reference form stays the other way out.
   */
  discardUnsentSwap(): void {
    const c = this.s.checkpoint;
    if (!c || c.hash || this.stopped || this.s.busy || c.account !== this.s.account) return;
    this.update({ checkpoint: null, recovered: null, checkpointFailed: false, error: null }); this.saveJourney();
  }
  retryFailedSwap(): void {
    if (!this.s.checkpointFailed || this.stopped || this.s.busy || this.s.checkpoint?.account !== this.s.account) return;
    this.update({ checkpoint: null, recovered: null, checkpointFailed: false, error: null,
      workspace: { ...this.s.workspace, stage: 'move', swapFirst: this.s.form.direction === 'out' } });
    this.saveJourney();
  }
  /** A staged swap's reference can be given, or a typed-in one changed while no result is known (audit UI-2). */
  private swapReferenceOpen(c: SwapCheckpoint | null): c is SwapCheckpoint {
    return !!c && c.account === this.s.account && !this.stopped
      && (!c.hash || (c.entered === true && this.s.recovered === null && !this.s.checkpointFailed));
  }
  /**
   * Saves a swap reference typed by the person only once a block of the
   * sending window holds it with the swap's call and account (audit UI-2).
   * Returns null when saved (or nothing to do), else the reason for the field.
   */
  async recoverSwapHash(hash: string): Promise<string | null> {
    const c = this.s.checkpoint;
    if (!this.swapReferenceOpen(c) || this.s.busy) return null;
    const reference = hash.trim();
    if (!isTxReference(reference)) { this.update({ error: 'move.invalid' }); return 'move.invalidReference'; }
    const problem = await this.checkReference(reference, 'out', c.firstBlock, c.callHex, c.account, null);
    if (problem) return problem;
    const now = this.s.checkpoint;
    if (now?.id !== c.id || !this.swapReferenceOpen(now)) return null;
    this.update({ checkpoint: { ...now, hash: reference, entered: true }, recovered: null, checkpointFailed: false }); this.saveJourney();
    void this.checkPreviousSwap();
    return null;
  }
  /**
   * Looks a typed reference up on its sending network (audit UI-2): on
   * Ethereum the transaction must be the saved one field by field, on
   * Polkadex a block of the window must hold it with the saved call and
   * signer. Null when it does, else the reason shown at the field.
   */
  private async checkReference(hash: string, direction: Direction, firstBlock: number, callHex: string, sender: string, evmTx: EvmTransaction | null, evmNonce?: EvmNonce): Promise<string | null> {
    try {
      if (direction === 'in') {
        const found = await this.d.evm.match(hash, evmTx!);
        if (found !== 'found') return found === 'missing' ? 'move.referenceNotFound' : 'move.referenceOther';
        // Once the nonce is known, an earlier transfer with the same call is not this one (audit MON-10).
        return !evmNonce || (await this.d.evm.nonce(hash, evmTx!))?.nonce === evmNonce.nonce ? null : 'move.referenceOther';
      }
      const bridge = this.d.session.bridge;
      if (!bridge?.locate) return 'move.referenceUnchecked';
      return await bridge.locate(hash, firstBlock, callHex, sender) ? null : 'move.referenceNotFound';
    } catch (e) { return failure(e) === 'move.changed' ? 'move.referenceOther' : 'move.referenceUnchecked'; }
  }
  /**
   * Never replace history that failed to load, or rows that could not be set aside.
   * Another tab may have saved since this one read (audit MON-11): the stored
   * moves are read again, any row this build cannot read is set aside first
   * (else nothing is written), and the other tab's moves and further-along
   * states are kept. Returns the merged history, or this one when not saved.
   */
  private saveHistory(history: MoveRecord[], justRecorded?: string): { saved: boolean; history: MoveRecord[] } {
    if (!this.d.storage || !this.historyReadable || !this.s.unreadableKept) return { saved: false, history };
    try {
      const stored = readStoredMoves(this.d.storage, this.d.net);
      if (stored.unreadable.length) keepUnreadable(this.d.storage, this.d.net.id, stored.unreadable, this.d.now());
      const kept = this.mergeHistory(history, stored.records, justRecorded);
      this.d.storage.setItem(this.key(), encodeMoves(kept));
      return { saved: true, history: kept };
    } catch { return { saved: false, history }; } // the person sees the unsaved notice
  }
  private record(r: MoveRecord, activate = true): void {
    const next = this.s.history.some((v) => v.id === r.id) ? this.s.history.map((v) => v.id === r.id ? r : v) : [r, ...this.s.history];
    const { saved: historySaved, history } = this.saveHistory(next, r.id), current = this.s.record;
    const latest = (id: string): MoveRecord => history.find((v) => v.id === id)!;
    this.update({ history, record: activate ? latest(r.id) : current && latest(current.id), historySaved, saved: historySaved && this.s.journeySaved });
  }
  private mergeHistory(history: MoveRecord[], stored: MoveRecord[], justRecorded?: string, refresh = false): MoveRecord[] {
    const theirs = new Map(stored.map((v) => [v.id, v] as const));
    const merged = history.map(m => {
      const s = theirs.get(m.id);
      if (!s) return m;
      // A replacement can change the hash without advancing the stage.
      if (refresh && this.s.historySaved && s.state === m.state && !m.swapCompleted) return s;
      return s.swapCompleted || STAGE[s.state] > STAGE[m.state] ? s : m;
    });
    // The stored order is the tracking order, newest first (review S2 M1, DECISIONS 207):
    // a row only the other tab has goes in just before the next row of its stored order this tab
    // also has, so a tab that has not seen a newer move never pushes it down.
    const ours = new Set(history.map((m) => m.id));
    let waiting: MoveRecord[] = [];
    for (const v of stored) {
      if (!ours.has(v.id)) { waiting.push(v); continue; }
      merged.splice(merged.findIndex((m) => m.id === v.id), 0, ...waiting); waiting = [];
    }
    merged.push(...waiting);
    // The list stays within the cap: only the oldest finished moves go, never the move on screen (UI-18).
    return trimMoves(merged, undefined, new Set([this.s.record?.id, justRecorded].filter((id): id is string => !!id)));
  }

  /** Refresh the list only. A storage event must never switch the active move or start a check. */
  refreshHistory(): void {
    if (!this.historyReadable) return;
    let stored: MoveRecord[];
    try { stored = readStoredMoves(this.d.storage, this.d.net).records; }
    catch { return; }
    const before = this.s.history, history = this.mergeHistory(before, stored, undefined, true);
    if (encodeMoves(history) === encodeMoves(before)) return;
    const checked = new Map(before.filter(row => !this.s.unchecked.includes(row.id)).map(row => [row.id, row.hash]));
    const pending = history.filter(row => checked.get(row.id) !== row.hash);
    this.update({ history, unchecked: unread(pending, this.d.net) });
  }

  exportHistory(): string {
    this.refreshHistory();
    return encodeMoves(this.s.history);
  }
  /** Saves history only: no read, signing request, or change to the active move/checkpoint. */
  retrySaveHistory(): boolean {
    const { saved: historySaved, history } = this.saveHistory(this.s.history), current = this.s.record;
    this.update({ history, record: current && history.find((v) => v.id === current.id)!, historySaved, saved: historySaved && this.s.journeySaved });
    return historySaved;
  }
  /**
   * Review S5 M1: an import never displaces a move already here. Imported rows are in progress until
   * read again, so the cap trim would take the room from this browser's own finished moves. Only as
   * many rows as fit are added, newest first; `full` counts the rest, and the page says so.
   */
  importHistory(text: string): { added: number; held: number; rejected: number; duplicates: number; otherNetwork: number; full: number; saved: boolean } {
    const parsed = parseMoves(text, this.d.net);
    const fresh = parsed.records.filter((r) => !this.s.history.some((v) => v.id === r.id));
    const room = Math.max(0, MOVE_HISTORY_CAP - this.s.history.length);
    const fits = new Set([...fresh].sort((a, b) => b.created - a.created).slice(0, room).map((r) => r.id));
    const added = fresh.filter((r) => fits.has(r.id));
    const full = fresh.length - added.length;
    const { saved, history } = this.saveHistory([...this.s.history, ...added]);
    // Imported rows are read by "Check again", or by the reload pass on the next visit.
    this.update({ history, historySaved: saved, saved: saved && this.s.journeySaved, unchecked: [...this.s.unchecked, ...unread(added, this.d.net)] });
    return { added: added.length, held: parsed.records.length - fresh.length, rejected: parsed.rejected, duplicates: parsed.duplicates, otherNetwork: parsed.otherNetwork, full, saved };
  }
  start(): void {
    this.stopped = false;
    this.offRuntime = this.d.session.onRuntimeChange(() => { this.version++; this.update({ review: null, error: 'move.changed' }); });
    void this.poll();
    // The active move is read by the regular check above; the reload pass reads the rest.
    // A finished outbound row may have been saved before the explorer's block-aware link was introduced.
    // Read that source once as well; it changes only the link position, never the move result.
    this.sweep(this.s.unchecked.filter((id) => id !== this.s.record?.id));
  }
  stop(): void {
    this.stopped = true; this.pollLifetime++; this.version++; this.offRuntime?.(); this.offWallet?.();
    this.queue = []; this.readers = 0;
    if (this.timer !== null) this.d.clearTimeout(this.timer);
  }

  /**
   * Recover the source block for one finished outbound move when its Activity row
   * has no explorer position. Reload never performs this read implicitly, so
   * finished rows remain immutable until the missing link is actually requested.
   */
  async repairFinished(id: string): Promise<MoveCheckResult> {
    if (this.stopped) return 'unavailable';
    const r = this.s.history.find((v) => v.id === id);
    if (!r || r.form.direction !== 'out' || !finalMove(r) || r.state === 'unreadable'
      || !r.hash || r.finalSource || r.ended || pinMismatch(r, this.d.net)) return 'complete';
    if (this.repairing.has(id)) return 'busy';
    this.repairing.add(id);
    const lifetime = this.pollLifetime;
    try {
      const next = await this.read(r);
      if (this.stopped || lifetime !== this.pollLifetime) return 'unavailable';
      const saved = this.noDowngrade(next, r.hash);
      if (saved.finalSource) {
        this.record(saved, false);
        return 'complete';
      }
      return 'pending';
    } catch {
      return 'error';
    } finally {
      this.repairing.delete(id);
    }
  }
  /**
   * The reload pass (audit UI-3, MON-8): every saved move still in progress is
   * read from the networks, at most MOVE_READERS at a time. A read error leaves
   * the row marked as not checked; it never sets the Move screen's error.
   */
  private sweep(ids: readonly string[]): void {
    this.queue = [...ids];
    this.startReaders();
  }
  private startReaders(): void {
    const lifetime = this.pollLifetime;
    while (this.readers < MOVE_READERS && this.queue.length) { this.readers++; void this.reader(lifetime); }
  }
  private async reader(lifetime: number): Promise<void> {
    for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
      const r = this.s.history.find((v) => v.id === id);
      if (!r || !this.s.unchecked.includes(id)) continue;
      let next: MoveRecord | null;
      try { next = await this.read(r); } catch (e) { next = failure(e) === 'move.failed' ? { ...r, state: 'failed' } : null; }
      // A stopped controller's readers end here; stop() has already reset the count.
      if (this.stopped || lifetime !== this.pollLifetime) return;
      if (next) { this.readDone(id); this.record(this.noDowngrade(next, r.hash), false); }
    }
    this.readers--;
  }
  /** One more row for the reload pass, marked as not checked in this visit until it is read. */
  private enqueue(id: string): void {
    this.update({ unchecked: [...this.s.unchecked.filter((v) => v !== id), id] });
    this.queue.push(id);
    this.startReaders();
  }
  private readDone(id: string): void { this.s = { ...this.s, unchecked: this.s.unchecked.filter((v) => v !== id) }; }
  /**
   * What a read may save (audit MON-18, UI-13): never a state earlier than the
   * stored one, and nothing over a finished move; failure is saved only on proof.
   */
  private noDowngrade(next: MoveRecord, from: string | null): MoveRecord {
    const stored = this.s.history.find((v) => v.id === next.id)!;
    // A read of a reference that was changed meanwhile says nothing about the new one (audit UI-2).
    // The read itself may follow a replacing reference (audit MON-10): `from` is the one it began with.
    if (stored.hash !== from) return stored;
    // A nonce saved while this read ran (review S2 M4) is kept: it belongs to the move, whatever its reference.
    if (stored.evmNonce && !next.evmNonce) next = { ...next, evmNonce: stored.evmNonce };
    // Check again on an unreadable move (review S2 M3, DECISIONS 209) keeps it unless the
    // read proves where it went: sent with its delivery reference, or failed. Its position goes.
    if (stored.state === 'unreadable') {
      if (!['delivery', 'delivered'].includes(next.state) && (next.state !== 'failed' || next.ended)) return stored;
      const { sourceBlock: _, ...proven } = next;
      return proven;
    }
    if (finalMove(stored)) {
      // A one-shot explorer repair may add only the authenticated source position.
      // Finished state, amounts and all other receipt facts remain immutable.
      if (!stored.finalSource && next.finalSource?.hash === stored.hash) return { ...stored, finalSource: next.finalSource };
      return stored;
    }
    // "Never sent" is no proof against a known delivery reference (review S2 L1, DECISIONS 211).
    if (next.state === 'failed') return next.ended === 'notSent' && stored.commitment ? stored : next;
    return STAGE[next.state] >= STAGE[stored.state] ? next : stored;
  }
  /** One read of a move: the sending network unless its delivery reference is known, then the delivery. */
  private async read(r: MoveRecord): Promise<MoveRecord> {
    const next = { ...r };
    // Older finished outbound rows may have a transaction reference but no final block.
    // Recover only that position; a missing/ambiguous lookup leaves state and amounts untouched.
    if (r.form.direction === 'out' && finalMove(r) && r.hash && !r.finalSource && !r.ended && !pinMismatch(r, this.d.net) && this.d.session.bridge) {
      const result = await this.d.session.bridge.source(r.hash, r.firstBlock, r.callHex, r.sender, !!r.sell);
      if ((result.state === 'sent' || result.state === 'failed') && result.block !== undefined) {
        next.finalSource = { hash: r.hash, block: result.block };
      }
      return next;
    }
    if (r.state === 'source') {
      if (r.form.direction === 'in') {
        if (r.approval) {
          if (await this.d.evm.receipt(r.hash!, r.evmTx!)) next.state = 'approved';
        } else {
          const commitment = await this.d.evm.sent(r.hash!, r.evmTx!);
          if (commitment) { next.commitment = commitment; next.state = 'delivery'; }
        }
        if (next.state === 'source') await this.followNonce(next);
      } else {
        const result = await this.d.session.bridge!.source(r.hash!, r.firstBlock, r.callHex, r.sender, !!r.sell);
        // A recheck must not pair an earlier block with a different wallet reference.
        delete next.finalSource;
        if ((result.state === 'sent' || result.state === 'failed') && result.block !== undefined) {
          next.finalSource = { hash: r.hash!, block: result.block };
        }
        if (result.state === 'sent') { next.commitment = result.commitment!; next.state = 'delivery'; if (r.sell) next.sell = settleSell(r, result); }
        else if (result.state === 'failed') next.state = 'failed';
        else if (result.state === 'expired') { next.state = 'failed'; next.ended = 'notSent'; }
        else if (result.state === 'unreadable') { next.state = 'unreadable'; next.sourceBlock = result.block!; }
      }
    }
    if (next.state === 'delivery' && next.commitment) {
      const arrived = next.form.direction === 'in' ? await this.d.session.bridge!.delivered(next.commitment) : await this.d.evm.delivered(next.commitment);
      next.state = arrived ? 'delivered' : 'delivery';
    }
    return next;
  }
  /**
   * Audit MON-10 (DECISIONS 205): an Ethereum transaction sped up, cancelled or dropped never
   * gets a receipt under the saved reference. Its nonce is read once; while
   * the original reference is followed and has no final receipt, the final
   * transaction that used the nonce is looked for. The same call under another
   * reference is followed instead, a different one ends the move as cancelled,
   * and one not found is said, with a way to enter the new reference. A read
   * that fails changes nothing; the next check asks again.
   */
  private async followNonce(next: MoveRecord): Promise<void> {
    try {
      if (!next.evmNonce) {
        const nonce = await this.d.evm.nonce(next.hash!, next.evmTx!);
        // Review S2 M4 (DECISIONS 210): a replacement with no transaction and no nonce only
        // says the node did not know the reference; once it does, following goes on as before.
        if (nonce) { next.evmNonce = nonce; if (next.replacement?.by === null && next.hash === next.replacement.original) delete next.replacement; }
        // Unknown to the node long after sending: sped up, cancelled or dropped before the nonce was
        // read. The reference form opens; it accepts only this move's call (audit UI-2).
        else if (!next.replacement && this.d.now() - next.created >= REFERENCE_UNSEEN_MS) next.replacement = { original: next.hash!, by: null };
        return;
      }
      // Only the original reference is asked about; a replacing one is read by its receipt.
      if (next.replacement && next.hash !== next.replacement.original) return;
      const found = await this.d.evm.replacement(next.hash!, next.evmTx!, next.evmNonce);
      const original = next.replacement?.original ?? next.hash!;
      if (found.kind === 'replaced') { next.hash = found.hash; next.replacement = { original, by: found.hash }; }
      else if (found.kind === 'cancelled') { next.state = 'failed'; next.ended = 'cancelled'; next.replacement = { original, by: found.hash }; }
      else if (found.kind === 'unknown') next.replacement = { original, by: null };
    } catch { /* read again on the next check */ }
  }
  /** Review S2 M4: the nonce is read as soon as the wallet returns the reference, while the node knows it. */
  private async readNonce(id: string, hash: string, tx: EvmTransaction): Promise<void> {
    let nonce: EvmNonce | null;
    try { nonce = await this.d.evm.nonce(hash, tx); } catch { return; } // the regular check asks again
    const now = this.s.history.find((v) => v.id === id);
    if (!nonce || this.stopped || now?.hash !== hash || now.evmNonce) return;
    this.record({ ...now, evmNonce: nonce }, false);
  }
  setAccount(a: SwapAccount | null): void {
    if (a?.address === this.account?.address && a?.source === this.account?.source) { this.account = a; return; }
    this.account = a; this.version++; this.update({ account: a?.address ?? null, review: null, recovered: null, checkpointFailed: false });
  }
  setForm(p: Partial<MoveForm>, swapFirst = this.s.workspace.swapFirst): void {
    if (this.s.busy || this.pending()) return;
    this.version++;
    this.update({ form: { ...this.s.form, ...p }, workspace: { ...this.s.workspace, swapFirst },
      review: null, error: null, recipientConfirmed: false });
    if (this.s.checkpoint) {
      if (this.s.form.direction === this.checkpointForm!.direction && this.s.form.asset === this.checkpointForm!.asset) this.checkpointForm = this.s.form;
      this.saveJourney();
    }
  }
  pending(): boolean { return !!this.s.record && !finalMove(this.s.record); }
  /**
   * The one-approval sell (FR-R4) is offered only behind its flag, the sell
   * route flag, the batch and move calls in the live runtime, the move fee
   * settings (release 394) and the batch adapter. Otherwise the staged
   * two-approval path is used.
   */
  sellAsOneApproval(): boolean {
    const d = this.d, caps = d.session.capabilities(), chain = d.session.bridge;
    return d.net.features.sellAsOneApproval && d.net.features.routeSell && caps.batchAll.ok && caps.hftSend.ok
      && !!chain?.ready() && !!chain.sendSell && !!chain.describeSell && !!chain.sellFee;
  }
  /** "Swap first" towards USDT out of Polkadex, with the one approval available. */
  sellMode(): boolean {
    const f = this.s.form;
    return this.s.workspace.swapFirst && f.direction === 'out' && f.asset === 'USDT' && this.sellAsOneApproval();
  }
  /** The move switch for a direction (flag, status file, configuration). */
  allows(direction: Direction): boolean { return this.d.allowed(direction); }
  /** The route switch (Buy for in, Sell for out); a guided route needs both. */
  allowsRoute(direction: Direction): boolean { return this.d.routeAllowed(direction); }
  async checkRoute(asset: AssetKey, combined = false): Promise<Route> {
    if (!this.d.allowed('out') || (combined && !this.allowsRoute('out')) || !this.d.session.bridge) throw new Error('move.paused');
    if (!this.d.session.bridge.ready()) throw new Error('move.upgradeRequired');
    const route = await this.d.session.bridge.route(asset);
    await this.d.evm.checkRoute(route);
    return route;
  }
  walletBalances(who: string) { return this.d.evm.walletBalances(who); }
  private chainParams() {
    const b = this.d.evm.config;
    return { chainId: b.chainId, chainName: b.chainName, rpcUrl: b.rpcUrl, explorerUrl: b.explorerUrl, nativeCurrency: b.nativeCurrency };
  }
  /** A display preference only. Never switch chains or change the move result. */
  async watchToken(asset: AssetKey): Promise<void> {
    const p = this.provider, version = this.version, bridge = this.d.net.bridge, token = walletToken(bridge, asset);
    if (!p || !bridge || !token || this.stopped || !this.s.evmAccount || this.s.evmWrongChain || this.s.busy) return;
    try {
      const chain = await p.request({ method: 'eth_chainId' });
      if (BigInt(chain) !== BigInt(bridge.chainId) || version !== this.version) return;
      await p.request({ method: 'wallet_watchAsset', params: { type: 'ERC20', options: { address: token.address, symbol: token.symbol, decimals: token.decimals } } });
    } catch { /* Declined or unsupported. The contract remains available for manual import. */ }
  }

  /** Bind the originating journey, even while the wallet chooser is open. */
  walletCheck(): () => boolean {
    const { direction } = this.s.form;
    const routed = !!this.s.workspace.route || (direction === 'out' && this.s.workspace.swapFirst);
    return () => this.d.allowed(direction) && (!routed || this.d.routeAllowed(direction));
  }
  /** ensureChain calls this before each network switch or addition. */
  private walletStep(current: () => boolean, allowed: () => boolean): () => boolean {
    return () => {
      if (!current()) return false;
      if (!allowed()) throw new Error('move.paused');
      return true;
    };
  }
  /**
   * Connects one Ethereum wallet (chosen in the EIP-6963 picker): access, then
   * the configured chain (switch, or add when the wallet does not know it),
   * then the account read AFTER the switch, because switching can change it.
   */
  async connect(provider: Eip1193 | null, name = ''): Promise<void> {
    if (this.connecting || this.s.busy || this.stopped) return;
    const allowed = this.walletCheck();
    if (!allowed()) { this.update({ error: 'move.paused' }); return; }
    if (!provider) { this.update({ error: 'move.noEvmWallet' }); return; }
    this.connecting = true;
    const version = ++this.version;
    this.offWallet?.(); this.offWallet = null; this.provider = null;
    this.update({ busy: true, walletPending: true, evmAccount: null, evmWallet: null, evmWrongChain: false, review: null, error: null });
    const current = () => !this.stopped && version === this.version;
    const valid = this.walletStep(current, allowed);
    try {
      await provider.request({ method: 'eth_requestAccounts' });
      if (!valid()) return;
      await ensureChain(provider, this.chainParams(), valid);
      if (!valid()) return;
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (!valid()) return;
      const selected = walletAccount(accounts);
      this.provider = provider;
      const onAccounts = (list: unknown) => { void this.followAccounts(provider, list); };
      const onChain = (id: unknown) => { void this.followChain(provider, id); };
      provider.on?.('accountsChanged', onAccounts); provider.on?.('chainChanged', onChain);
      this.offWallet = () => { provider.removeListener?.('accountsChanged', onAccounts); provider.removeListener?.('chainChanged', onChain); };
      this.update({ evmAccount: selected, evmWallet: name, review: null, error: null });
    } catch (e) {
      if (current()) this.update({ error: failure(e) === 'move.unavailable' ? 'move.walletCancelled' : failure(e) });
    }
    finally { this.connecting = false; this.update({ busy: false, walletPending: false }); }
  }
  /** The wallet changed account: the open review is closed; in-flight records keep the account that sent them. */
  private followAccounts(provider: Eip1193, list: unknown): void {
    if (this.provider !== provider || this.stopped) return;
    let next: string | null = null, why = 'move.evmDisconnected';
    try { next = walletAccount(list); } catch (e) { why = failure(e); }
    if (next === this.s.evmAccount) return;
    this.version++;
    if (!next) { this.disconnectEvm(why); return; }
    this.update({ evmAccount: next, review: null, error: 'move.evmAccountChanged' });
  }
  /** The wallet changed network: no review until it is back on the configured one. */
  private async followChain(provider: Eip1193, id: unknown): Promise<void> {
    if (this.provider !== provider || this.stopped) return;
    let ok = false;
    try { ok = BigInt(id as string) === BigInt(this.d.evm.config.chainId); } catch { ok = false; }
    this.version++;
    if (!ok) { this.update({ evmWrongChain: true, review: null, error: 'move.wrongNetwork' }); return; }
    const version = this.version;
    try {
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (version !== this.version || this.provider !== provider || this.stopped) return;
      this.update({ evmWrongChain: false, evmAccount: walletAccount(accounts), review: null, error: null });
    } catch (e) { if (version === this.version && this.provider === provider) this.disconnectEvm(failure(e) === 'move.evmWalletAddress' ? 'move.evmWalletAddress' : 'move.evmDisconnected'); }
  }
  /** "Switch to" the bridge's Ethereum network after the wallet moved away. */
  async switchEvmChain(): Promise<void> {
    const provider = this.provider;
    if (!provider || this.s.busy || this.stopped) return;
    const allowed = this.walletCheck();
    if (!allowed()) { this.update({ error: 'move.paused' }); return; }
    const version = ++this.version;
    const valid = this.walletStep(() => version === this.version && !this.stopped, allowed);
    this.update({ busy: true, walletPending: true, error: null });
    try {
      await ensureChain(provider, this.chainParams(), valid);
      if (!valid()) return;
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (!valid()) return;
      this.update({ evmWrongChain: false, evmAccount: walletAccount(accounts), review: null, error: null });
    } catch (e) {
      if (version !== this.version || this.stopped) return;
      const reason = failure(e);
      if (reason === 'move.evmWalletAddress' || reason === 'move.evmDisconnected') this.disconnectEvm(reason);
      else this.update({ error: reason === 'move.unavailable' ? 'move.wrongNetwork' : reason });
    }
    finally { this.update({ busy: false, walletPending: false }); }
  }
  /** Forget the Ethereum wallet here (the wallet keeps its own site permission). */
  disconnectEvm(error: string | null = null): void {
    this.offWallet?.(); this.offWallet = null; this.provider = null; this.version++;
    this.update({ evmAccount: null, evmWallet: null, evmWrongChain: false, review: null, error });
  }
  private async listed(asset: AssetKey, token: string, who: string, key: string): Promise<'clear' | 'notChecked'> {
    const supported = this.d.net.bridge!.blockListCheck[asset];
    const answer = await this.d.evm.blockList(token, who, supported);
    if (answer === 'listed') throw new Error(key);
    if (supported && answer !== 'clear') throw new Error('move.blockListUnavailable');
    return answer;
  }
  private directAmounts(form: MoveForm, route: Route) {
    const d = this.d;
    const sourceDecimals = form.direction === 'in' ? route.evmDecimals : route.localDecimals;
    const destDecimals = form.direction === 'in' ? route.localDecimals : route.evmDecimals;
    const parsed = parseAmount(form.text, sourceDecimals);
    if (!parsed.ok) throw new Error('move.amountInvalid');
    const symbol = symbolOf(d.net, form.asset);
    let received: bigint, amount = parsed.value;
    if (form.direction === 'out') {
      // FR-B10: round down to what Ethereum can hold, never send a remainder that would be lost.
      try { ({ sent: amount, received } = roundDownForDestination(parsed.value, sourceDecimals, destDecimals)); }
      catch { throw new MoveError('move.roundsToZero', { min: `${toDecimalString(smallestMove(sourceDecimals, destDecimals), sourceDecimals)} ${symbol}` }); }
    } else {
      try { received = convertAmount(parsed.value, sourceDecimals, destDecimals); } catch { throw new Error('move.precision'); }
    }
    // FR-B8: measured on the Polkadex side (what leaves it, or what arrives on it).
    const cap = d.net.bridge!.advisoryCaps[form.direction][form.asset];
    if (capVerdict(form.direction === 'in' ? received : amount, cap) === 'over') {
      throw new MoveError('move.capExceeded', { cap: `${toDecimalString(cap!, route.localDecimals)} ${symbol}` });
    }
    return { parsed, amount, received, cap };
  }

  /** Keep the request bound to the same form, accounts, chain and runtime
   * until extension access. A version change retains its original warning. */
  directWalletCheck(): () => boolean {
    const version = this.version;
    return () => {
      if (version !== this.version) return false;
      if (this.d.session.state() !== 'connected') { this.setError('move.offline'); return false; }
      if (!this.d.session.bridge!.ready()) { this.setError('move.upgradeRequired'); return false; }
      return true;
    };
  }

  /** Check the public parts of a direct transfer before requesting either account.
   * The subsequent review still reads everything afresh, including balances and fees. */
  checkDirectWallet(): Promise<void> {
    const d = this.d, chain = d.session.bridge!;
    if (d.session.state() !== 'connected') throw new Error('move.offline');
    if (!chain.ready()) throw new Error('move.upgradeRequired');
    const { form, pastedRecipient, account } = this.s;
    if (form.direction === 'in' && this.s.evmWrongChain) throw new Error('move.wrongNetwork');
    const pasted = pastedRecipient.trim();
    if (form.direction === 'in' && !account && pasted && !checkSs58(pasted, d.hash).ok) throw new Error('move.pastedInvalid');
    return this.checkDirectRoute(form, form.recipient || this.s.evmAccount);
  }

  private async checkDirectRoute(form: MoveForm, recipient: string | null): Promise<void> {
    const d = this.d;
    if ((await d.session.selfCheck()).length) throw new Error('move.routeMismatch');
    const route = await d.session.bridge!.route(form.asset);
    this.directAmounts(form, route);
    const token = await d.evm.checkRoute(route);
    if (form.direction === 'out' && recipient) {
      evmRecipient20(recipient, [route.contract, token, ...bridgeContracts(d.net.bridge!)]);
    }
  }

  private async prepare(pin?: MoveReview): Promise<MoveReview> {
    const d = this.d, chain = d.session.bridge, form = { ...this.s.form }, account = this.account, evmAccount = this.s.evmAccount;
    const sell = this.sellMode();
    if (!chain || !d.net.bridge || d.session.state() !== 'connected') throw new Error('move.offline');
    if (!chain.ready()) throw new Error('move.upgradeRequired');
    const signing = d.session.capabilities().signing;
    if ((form.direction === 'out' || this.s.workspace.route) && !signing.ok) throw new Error(signing.reason);
    if (!d.allowed(form.direction)) throw new Error('move.paused');
    // Every leg of a guided route also needs that route's switch, not only the move switch.
    if (this.s.workspace.route && !d.routeAllowed(form.direction)) throw new Error('move.paused');
    // J7: moving in needs only a destination; without a wallet a pasted Polkadex address is used.
    const pastedText = this.s.pastedRecipient.trim();
    const pasted = form.direction === 'in' && !account;
    if (!account && (form.direction === 'out' || !pastedText)) throw new Error('move.connectPolkadex');
    if (pasted && !checkSs58(pastedText, d.hash).ok) throw new Error('move.pastedInvalid');
    if ((await d.session.selfCheck()).length) throw new Error('move.routeMismatch');
    const route = await chain.route(form.asset);
    const sender = form.direction === 'in' ? evmAccount : account!.address;
    if (!sender) throw new Error('move.connectEthereum');
    if (form.direction === 'in' && this.s.evmWrongChain) throw new Error('move.wrongNetwork');
    let recipient: string;
    const typedEvm = form.recipient || evmAccount || '';
    // Exactly 20 bytes before anything else: the HFT send takes any bytes (runtime 394).
    if (form.direction === 'out' && evmAddressProblem(typedEvm)) throw new Error('move.evmAddress');
    try { recipient = form.direction === 'in' ? account?.address ?? pastedText : address(typedEvm); }
    catch { throw new Error('move.invalid'); }
    // J2 step 3: an Ethereum address that is not the connected wallet is confirmed like a pasted one.
    const typed = pasted || (form.direction === 'out' && recipient !== evmAccount);
    if (sell) return this.prepareSell(form, route, account!, recipient, typed, pin?.sell ? pin : undefined);
    const { parsed, amount, received, cap } = this.directAmounts(form, route);
    let blockList: MoveReview['blockList'];
    let outToken: string | undefined, lacking: bigint | null = null;
    let evm: EvmQuote | null = null, plan: MovePlan | null = null, tokenFee: bigint, networkFee: bigint, deliveryFee: bigint, callHex: string;
    if (form.direction === 'in') {
      const receiving = await d.session.balances(recipient);
      if ((form.asset === 'PDEX' && receiving.native.free + received < d.net.assets.PDEX.minBalance)
        || (form.asset === 'USDT' && ['Frozen', 'Blocked'].includes(receiving.usdt.status))) throw new Error('move.receivingBalance');
      if (form.asset === 'USDT') lacking = pdexLacking(receiving.native, d.net.assets.PDEX.minBalance);
      const decoded = checkSs58(recipient, d.hash);
      if (!decoded.ok) throw new Error('move.invalid');
      const to = `0x${Array.from(decoded.publicKey, (b) => b.toString(16).padStart(2, '0')).join('')}`;
      evm = await d.evm.quote(route, sender, to, parsed.value);
      // The issuer refuses transfers from a listed sender: say so before any token permission.
      blockList = await this.listed(form.asset, evm.token, sender, 'move.senderListed');
      tokenFee = evm.tokenFee; networkFee = evm.approval ? evm.approvalGasFee : evm.gasFee; deliveryFee = evm.value;
      const budget = bridgeBudget(parsed.value, tokenFee, deliveryFee, networkFee, false);
      if (evm.balance < budget.token || evm.nativeBalance < budget.native) throw new Error('move.balance');
      callHex = (evm.approval ?? evm.send).data;
    } else {
      const token = outToken = await d.evm.checkRoute(route);
      this.refuseContractRecipient(recipient, route, token);
      // A listed bridge contract could never pay out; a listed recipient could never receive.
      await this.listed(form.asset, token, route.contract, 'move.contractListed');
      blockList = await this.listed(form.asset, token, recipient, 'move.recipientListed');
      const owner = account!.address;
      tokenFee = owner === route.collector ? 0n : route.tokenFee;
      deliveryFee = d.net.bridge.relayerFee;
      plan = { assetId: route.assetId, destination: { Evm: d.net.bridge.chainId }, recipient,
        amount, timeout: d.net.bridge.timeoutSeconds, relayerFee: deliveryFee, callData: null };
      networkFee = await chain.fee(plan, owner); callHex = chain.describe(plan);
      const balances = await d.session.balances(owner);
      const budget = bridgeBudget(amount, tokenFee, deliveryFee, networkFee, form.asset === 'PDEX');
      if (spendableNative(balances.native, d.net.assets.PDEX.minBalance, true) < budget.native
        || (form.asset === 'USDT' && spendableAsset(balances.usdt, d.net.assets.USDT!.minBalance, true) < budget.token)) throw new Error('move.balance');
    }
    return { form, route, sender, recipient, amount, received, tokenFee, networkFee, deliveryFee, callHex, plan, evm, created: d.now(), token: evm ? evm.token : outToken!,
      timeoutSeconds: d.net.bridge.timeoutSeconds, typed: parsed.value, blockList, cap, pasted: typed, pdexLacking: lacking };
  }
  /**
   * The one-approval sell (FR-R4): a fresh exact-in quote at the swap screen's
   * head with its price checks, then utility.batch_all(swap, move of the
   * protected minimum less the move fee, rounded down per FR-B10). With `pin`
   * (the open review, at approval time) the reviewed amounts are kept when
   * the fresh minimum is at least the reviewed one, so the same call is
   * approved; a worse price produces new figures and a new review.
   */
  /** Tokens sent to a contract the move itself uses can never be claimed (MON-4). */
  private refuseContractRecipient(recipient: string, route: Route, token: string): void {
    const bridge = this.d.net.bridge!;
    if (evmRecipientProblem(recipient, [route.contract, token, ...bridgeContracts(bridge)]) === 'contract') throw new Error('move.evmRecipientContract');
  }
  private async prepareSell(form: MoveForm, route: Route, account: SwapAccount, recipient: string, pasted: boolean, pin?: MoveReview): Promise<MoveReview> {
    const d = this.d, chain = d.session.bridge!, bridge = d.net.bridge!, usdt = d.net.assets.USDT!;
    if (!d.routeAllowed('out')) throw new Error('move.paused');
    const parsed = parseAmount(form.text, d.net.assets.PDEX.decimals);
    if (!parsed.ok) throw new Error('move.amountInvalid');
    const m = this.market, bps = m.protectionBps;
    if (!m.head || bps === null || !m.crossCheck) throw new Error('move.priceCheck');
    const q = await d.session.quote({ kind: 'exactIn', from: d.net.assets.PDEX.kind, to: usdt.kind, amount: parsed.value }, m.head);
    if (typeof q !== 'object' || q.consistency !== 'match') throw new Error('move.priceCheck');
    // At approval the cross-check is run again, as the swap screen does before its wallet.
    const cross = pin ? await d.session.crossCheck().catch(() => null) : m.crossCheck;
    if (!cross) throw new Error('move.priceCheck');
    const ref = cross.reference;
    const verdict = integrityVerdict({ consistency: q.consistency, crossCheck: cross.result,
      deviationBps: quoteDeviationBps(toPoolOrder(true, q.reserveIn, q.reserveOut), ref?.reserves ?? null),
      storedDeviationBps: null, referenceAgeBlocks: ref ? q.at.number - ref.number : null }, d.net.limits);
    // A sell has no deviation step of its own: anything the swap screen would question is refused here.
    if (verdict.block || verdict.review) throw new Error('move.priceCheck');
    const singleCap = d.net.limits.singleSourceSwapCapUsdt;
    if (verdict.singleSource && singleCap !== null && q.amountOut > singleCap) throw new Error('move.priceCheck');
    const tokenFee = account.address === route.collector ? 0n : route.tokenFee;
    const keep = pin?.sell && pin.sell.amountIn === parsed.value && pin.sell.protectionBps === bps && pin.tokenFee === tokenFee
      && minReceived(q.amountOut, bps) >= pin.sell.minOut ? pin : null;
    let amounts: { minOut: bigint; send: bigint; arrives: bigint; leftover: bigint };
    try { amounts = keep ? { minOut: keep.sell!.minOut, send: keep.amount, arrives: keep.received, leftover: keep.sell!.leftover } : planSell(q.amountOut, bps, tokenFee, usdt.minBalance, route.localDecimals, route.evmDecimals); }
    catch { throw new Error('move.sellTooSmall'); }
    if (impactLevel(q.impactBps, d.net.limits) !== 'none') throw new MoveError('move.sellImpact', { percent: percentText(d.net.limits.impactWarnBps) });
    const cap = bridge.advisoryCaps.out.USDT;
    if (capVerdict(amounts.send, cap) === 'over') throw new MoveError('move.capExceeded', { cap: `${toDecimalString(cap!, route.localDecimals)} ${symbolOf(d.net, 'USDT')}` });
    const token = await d.evm.checkRoute(route);
    this.refuseContractRecipient(recipient, route, token);
    await this.listed('USDT', token, route.contract, 'move.contractListed');
    const blockList = await this.listed('USDT', token, recipient, 'move.recipientListed');
    const quoteOut = keep ? keep.sell!.quoteOut : q.amountOut, impactBps = keep ? keep.sell!.impactBps : q.impactBps;
    const swap: SwapPlan = { ...planSwap(q, { protectionBps: bps, sendTo: account.address, keepAlive: true }, d.net.limits), amountOutMin: amounts.minOut, amountOut: quoteOut };
    const deliveryFee = bridge.relayerFee;
    const plan: MovePlan = { assetId: route.assetId, destination: { Evm: bridge.chainId }, recipient, amount: amounts.send, timeout: bridge.timeoutSeconds, relayerFee: deliveryFee, callData: null };
    const networkFee = await chain.sellFee!({ swap, move: plan }, account.address), callHex = chain.describeSell!({ swap, move: plan });
    const balances = await d.session.balances(account.address);
    if (['Frozen', 'Blocked'].includes(balances.usdt.status)) throw new Error('move.receivingBalance');
    // PDEX: the amount sold, the delivery fee and the buffered network fee, keeping the wallet minimum.
    if (spendableNative(balances.native, d.net.assets.PDEX.minBalance, true) < bridgeBudget(parsed.value, 0n, deliveryFee, networkFee, true).native) throw new Error('move.balance');
    return { form, route, sender: account.address, recipient, amount: amounts.send, received: amounts.arrives, tokenFee, networkFee, deliveryFee, callHex, plan, evm: null,
      created: d.now(), token, timeoutSeconds: bridge.timeoutSeconds, typed: amounts.send, blockList, cap,
      sell: { amountIn: parsed.value, quoteOut, minOut: amounts.minOut, leftover: amounts.leftover, impactBps, protectionBps: bps, swap }, pasted };
  }
  private capped(r: MoveReview): boolean {
    return r.form.direction === 'out' && !!this.d.net.bridge?.hasDailyPayoutCap;
  }
  /** Compare the actual payout, after rounding and any protected sell,
   * with destination units. This snapshot never reserves capacity. */
  private async checkPayout(r: MoveReview): Promise<void> {
    let left: bigint;
    try { left = await this.d.evm.dailyRemaining(r.route); }
    catch { throw new Error('move.dailyUnavailable'); }
    if (r.received > left) throw new MoveError(left === 0n ? 'move.dailyExhausted' : 'move.dailyExceeded', {
      left: `${toDecimalString(left, r.route.evmDecimals)} ${symbolOf(this.d.net, r.form.asset)}`,
    });
    r.dailyLeft = left;
  }
  /** Read only. The form must never install its preview as an approvable review. */
  async readQuote(): Promise<MoveReview> {
    const review = await this.prepare();
    if (this.capped(review)) await this.checkPayout(review);
    return review;
  }

  async review(): Promise<void> {
    if (this.s.busy || this.pending()) return;
    const version = ++this.version; this.update({ busy: true, review: null, error: null });
    try {
      const review = await this.readQuote();
      if (version === this.version) this.update({ review, recipientConfirmed: false });
    }
    // review() only reads (nothing is signed or submitted before confirm()), so an unrecognised error truthfully says nothing was sent.
    catch (e) { if (version === this.version) this.failRoute(e); }
    finally { this.update({ busy: false }); }
  }
  closeReview(): void { this.version++; this.update({ review: null }); }
  /**
   * Saves a sending reference typed by the person only once its network
   * confirms it is this move's transaction (audit UI-2, DECISIONS 204).
   * Returns null when saved (or nothing to do), else the reason for the field.
   */
  async recoverHash(hash: string, id?: string): Promise<string | null> {
    const r = id ? this.s.history.find((v) => v.id === id) : this.s.record;
    if (!r || !referenceOpen(r) || pinMismatch(r, this.d.net) || this.stopped) return null;
    const reference = hash.trim();
    if (!isTxReference(reference)) { this.update({ error: 'move.invalid' }); return 'move.invalidReference'; }
    const problem = await this.checkReference(reference, r.form.direction, r.firstBlock, r.callHex, r.sender, r.evmTx, r.evmNonce);
    if (problem) return problem;
    const now = this.s.history.find((v) => v.id === r.id)!;
    if (this.stopped || !referenceOpen(now)) return null;
    // A reference entered for a replaced transaction is the one that replaced it (audit MON-10).
    const replacement = now.replacement ? { replacement: { original: now.replacement.original, by: reference } } : {};
    this.record({ ...now, hash: reference, state: 'source', commitment: null, entered: true, ...replacement }, false);
    // Busy with another check: the reload pass reads it once that ends (review S2 L7).
    void this.poll(r.id).then((result) => { if (result === 'busy') this.enqueue(r.id); });
    return null;
  }
  async confirm(): Promise<void> {
    const review = this.s.review;
    if (!review || this.s.busy || this.pending()) return;
    if (review.pasted && !this.s.recipientConfirmed) { this.update({ error: confirmKey(review) }); return; }
    const account = this.account, evmAccount = this.s.evmAccount;
    let refusal: UserError | undefined;
    const version = this.version, routed = this.s.workspace.route !== null; this.update({ busy: true, error: null });
    try {
      const fresh = await this.prepare(review);
      if (this.d.refreshStatus && !await this.d.refreshStatus(fresh.form.direction).catch(() => false)) throw new Error('move.paused');
      if (version !== this.version || this.stopped) return;
      const changed = fingerprint(review) !== fingerprint(fresh) || fresh.networkFee > review.networkFee * 12n / 10n
        || (fresh.pdexLacking ?? 0n) > (review.pdexLacking ?? 0n);
      if (!changed && !this.d.allowed(fresh.form.direction)) throw new Error('move.paused');
      const firstBlock = changed ? null : await this.d.session.bridge!.head();
      if (version !== this.version || this.stopped) return;
      // Last asynchronous check before starting the wallet flow. A changed
      // review must also display fresh capacity, never the previous snapshot.
      if (this.capped(fresh)) {
        try { await this.checkPayout(fresh); }
        catch (e) {
          if (version === this.version && !this.stopped) {
            this.update({ review: null, recipientConfirmed: false, error: failure(e), errorVars: failureVars(e) });
          }
          return;
        }
        if (version !== this.version || this.stopped) return;
      }
      if (firstBlock === null) {
        this.update({ review: fresh, error: 'move.changed', recipientConfirmed: false }); return;
      }
      if (!this.d.allowed(fresh.form.direction) || ((fresh.sell || routed) && !this.d.routeAllowed(fresh.form.direction))) throw new Error('move.paused');
      // The tick is read again here: it can be cleared while the checks above run.
      if (fresh.pasted && !this.s.recipientConfirmed) { this.update({ error: confirmKey(fresh) }); return; }
      const r: MoveRecord = { id: this.d.randomId(), network: this.d.net.genesisHash!, form: fresh.form, sender: fresh.sender, recipient: fresh.recipient,
        amount: fresh.amount.toString(), received: fresh.received.toString(), route: fresh.route, created: this.d.now(), firstBlock,
        hash: null, commitment: null, callHex: fresh.callHex, evmTx: fresh.evm ? fresh.evm.approval ?? fresh.evm.send : null,
        approval: !!fresh.evm?.approval, state: 'unknown', timeoutSeconds: fresh.evm?.approval ? null : fresh.timeoutSeconds,
        sell: fresh.sell ? { amountIn: fresh.sell.amountIn.toString(), minOut: fresh.sell.minOut.toString(), quoteOut: fresh.sell.quoteOut.toString(),
          tokenFee: fresh.tokenFee.toString(), actualOut: null, leftover: null } : null };
      this.record(r); this.update({ review: null, checkpoint: null, recovered: null }); this.saveJourney();
      const beforeWallet = () => {
        if (this.stopped || version !== this.version) {
          const changed = this.account?.address !== account?.address || this.account?.source !== account?.source || this.s.evmAccount !== evmAccount;
          refusal = changed ? APPROVAL_ACCOUNT : APPROVAL_INVALID;
          throw new Error('move.cancelled');
        }
        if (!this.d.allowed(fresh.form.direction) || ((fresh.sell || routed) && !this.d.routeAllowed(fresh.form.direction))) {
          refusal = statusRefusal(this.d.hasRecentStatus);
          throw new Error('move.paused');
        }
      };
      if (fresh.form.direction === 'in') {
        const hash = await this.d.evm.send(this.provider!, r.evmTx!, beforeWallet);
        this.record({ ...r, hash, state: 'source' });
        void this.readNonce(r.id, hash, r.evmTx!);
      } else {
        let walletRequested = false;
        try {
          const handlers: SendHandlers = {
            beforeWallet,
            onWalletRequest: () => { walletRequested = true; },
            onSentBlock: (firstBlock) => { if (this.s.record?.id === r.id) this.record({ ...this.s.record, firstBlock }); },
            onTxHash: (hash) => { if (this.s.record?.id === r.id) this.record({ ...this.s.record, hash, state: 'source' }); },
            emit: (e) => {
              if (this.s.record?.id !== r.id) return;
              // Never call an interrupted broadcast a failure. Keep its hash for rechecking.
              if (e.type === 'walletRejected' || (e.type === 'thrown' && !walletRequested)) {
                this.record({ ...this.s.record!, state: 'failed' });
                const fallback = e.type === 'walletRejected' ? 'move.walletCancelled' : e.failure.code === UNKNOWN_EXTENSION.code ? UNKNOWN_EXTENSION.main : 'move.failed';
                this.update({ error: refusal && !walletRequested ? refusal.main : fallback });
              } else if (e.type === 'thrown') {
                // Audit MON-9: the node refused it after the wallet request. An approved
                // transaction has its reference and the sending window decides it; with
                // none, nothing was approved and nothing can reach the network.
                if (this.s.record!.hash) this.update({ error: 'move.nodeRefused' });
                else { this.record({ ...this.s.record!, state: 'failed', ended: 'notSent' }); this.update({ error: 'move.notSent' }); }
              }
            },
          };
          if (fresh.sell) this.d.session.bridge!.sendSell!({ swap: fresh.sell.swap, move: fresh.plan! }, fresh.callHex, this.account!, handlers);
          else this.d.session.bridge!.send(fresh.plan!, fresh.callHex, this.account!, handlers);
        } catch (e) {
          if (!walletRequested) throw new SubmissionNotStarted(e);
          throw e;
        }
      }
    } catch (e) {
      const r = this.s.record;
      if (r?.state === 'unknown' && (e instanceof SubmissionNotStarted || (e as { code?: number })?.code === 4001)) this.record({ ...r, state: 'failed' });
      let error = failure(e);
      if (e instanceof SubmissionNotStarted) {
        if (refusal) error = refusal.main;
        else if (error === 'move.accountChanged') error = APPROVAL_ACCOUNT.main;
        else if (error === 'move.wrongNetwork') error = 'move.approvalNetwork';
      }
      this.update({ error, errorVars: failureVars(e) });
    } finally { this.update({ busy: false }); }
  }
  async poll(id?: string): Promise<MoveCheckResult> {
    if (this.stopped) return 'unavailable';
    // A finished move is not read again: nothing a read answers can change it (audit UI-13).
    // The startup poll has no id, so apply the same guard to the active record as to a manual check.
    // An unreadable one is read when asked: a later read may prove its result (review S2 M3).
    const target = id ? this.s.history.find((v) => v.id === id) : this.s.record;
    if (target && finalMove(target) && target.state !== 'unreadable') return 'complete';
    // Nor is one naming an unpinned token contract (review S1 L2).
    if (target && pinMismatch(target, this.d.net)) return 'unavailable';
    if (this.polling) return 'busy';
    if (this.timer !== null) { this.d.clearTimeout(this.timer); this.timer = null; }
    this.polling = true;
    const lifetime = this.pollLifetime;
    const original = id ? this.s.history.find((v) => v.id === id) : this.s.record;
    const r = id && original?.hash ? { ...original, state: 'source' as const, commitment: null } : original;
    try {
      if (r?.hash && !finalMove(r)) {
        const next = await this.read(r);
        if (!this.stopped && lifetime === this.pollLifetime && this.s.history.some((v) => v.id === r.id)) {
          const saved = this.noDowngrade(next, r.hash);
          this.readDone(r.id); this.record(saved, false); this.update({ error: null });
          return finalMove(saved) ? 'complete' : 'pending';
        }
      }
    } catch (e) {
      if (!this.stopped && lifetime === this.pollLifetime && r && this.s.history.some((v) => v.id === r.id)) {
        if (failure(e) === 'move.failed') { this.readDone(r.id); this.record(this.noDowngrade({ ...r, state: 'failed' }, r.hash), false); }
        this.update({ error: failure(e) });
        return failure(e) === 'move.failed' ? 'complete' : 'error';
      }
    } finally {
      this.polling = false;
      if (!this.stopped) this.timer = this.d.setTimeout(() => { void this.poll(); }, 12_000);
    }
    return 'unavailable';
  }
}
