import { savedMoveAssetId, type PolkadexNetworkConfig } from '../../config/networks.ts';
import type { MoveRecord, SellFacts } from './controller.ts';
import { jsonItems, reasonOf, type UnreadableReason } from '../../core/storage/unreadable.ts';
import { sameAccount, type Blake2b512 } from '../../core/encoding/ss58.ts';
import { ACTIVITY_CAP } from '../../core/activity/activity.ts';
import { evmAddressProblem } from '../../core/bridge/evmAddress.ts';
import { isTxReference } from '../../core/tx/reference.ts';

/**
 * Display-only order, newest first; never reorders the controller's tracking
 * or backup data (with no wallet connected Activity lists every saved move
 * this way, audit UI-4).
 */
export function movesNewestFirst(records: readonly MoveRecord[]): MoveRecord[] {
  return [...records].sort((a, b) => b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The moves of one Polkadex account, newest first: the recipient of a move in, the sender of a move out. */
export function movesForAccount(records: readonly MoveRecord[], account: string | null, hash: Blake2b512 | null): MoveRecord[] {
  if (!account || !hash) return [];
  return movesNewestFirst(records.filter((r) => sameAccount(r.form.direction === 'in' ? r.recipient : r.sender, account, hash)));
}

const states = new Set(['unknown', 'source', 'delivery', 'delivered', 'approved', 'failed', 'unreadable']);
/** Exactly 20 bytes (runtime 394 does not check the HFT recipient length). */
const evmAddress = (x: unknown): x is string => evmAddressProblem(x) === null;
const bytes = /^0x(?:[0-9a-fA-F]{2})+$/;
const amount = /^(0|[1-9]\d{0,38})$/;
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const object = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const localAddress = (x: unknown): x is string => typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(x);

/** Historical durations need not match today's settings; conversion to milliseconds must stay exact. */
export const validMoveWindow = (n: unknown): n is number => count(n) && n <= Math.floor(Number.MAX_SAFE_INTEGER / 1000);

/**
 * A saved sale keeps its reviewed figures. What happened is read again from
 * the chain, except in this app's own store, where the figures settled from
 * the sending network's events are kept with the state they belong to.
 */
function sellOf(x: unknown, own = false): SellFacts | null | undefined {
  if (x === null || x === undefined) return null;
  if (!object(x) || ![x.amountIn, x.minOut, x.quoteOut, x.tokenFee].every((v) => typeof v === 'string' && amount.test(v))) return undefined;
  const settled = (v: unknown): string | null => own && typeof v === 'string' && amount.test(v) ? v : null;
  return { amountIn: x.amountIn, minOut: x.minOut, quoteOut: x.quoteOut, tokenFee: x.tokenFee, actualOut: settled(x.actualOut), leftover: settled(x.leftover) };
}

/**
 * True when a saved row names a token contract other than the one pinned in
 * config for its asset (review S1 L2), or a move in calls another contract.
 * An approval's own target is the underlying token, which only Ethereum knows.
 * Such a row is kept and shown as saved, with a warning, and never tracked:
 * a crafted backup must not show a tracked delivery through another contract.
 * Without a bridge nothing is pinned and nothing is tracked.
 */
export function pinMismatch(r: MoveRecord, net: Readonly<PolkadexNetworkConfig>): boolean {
  if (!net.bridge) return false;
  const contract = r.route.contract.toLowerCase();
  return contract !== net.bridge.tokens[r.form.asset].toLowerCase()
    || (r.form.direction === 'in' && !r.approval && r.evmTx !== null && r.evmTx.to.toLowerCase() !== contract);
}

/** States after which nothing more happens to a move. */
export const FINAL_MOVE_STATES: readonly MoveRecord['state'][] = Object.freeze(['delivered', 'approved', 'failed', 'unreadable']);
export const finalMove = (r: Pick<MoveRecord, 'state'>): boolean => FINAL_MOVE_STATES.includes(r.state);

/** Moves are capped like swaps and pool changes: one constant (CEO decision 2, UI-18). */
export const MOVE_HISTORY_CAP = ACTIVITY_CAP;

/**
 * Keeps at most `cap` moves by dropping the oldest FINISHED ones. A move that is in progress, unreadable
 * (set aside, awaiting a newer build) or in `keep` (the one on screen) is never dropped, so the list may
 * stay over the cap when nothing else can go. The order of what is kept is unchanged.
 */
export function trimMoves<T extends Pick<MoveRecord, 'id' | 'state' | 'created'>>(list: T[], cap = MOVE_HISTORY_CAP, keep: ReadonlySet<string> = new Set()): T[] {
  const excess = list.length - cap;
  if (excess <= 0) return list;
  const drop = new Set(list.filter((r) => finalMove(r) && r.state !== 'unreadable' && !keep.has(r.id))
    .sort((a, b) => a.created - b.created).slice(0, excess).map((r) => r.id));
  return drop.size === 0 ? list : list.filter((r) => !drop.has(r.id));
}

/** Imported history is tracking input only. Every transaction with a hash
 * returns to source verification, even if the file claimed it was delivered. */
export function parseMoves(text: string, net: Readonly<PolkadexNetworkConfig>) {
  const { records, rejected, duplicates, unreadable } = parseMovesKeeping(text, net);
  return { records, rejected, duplicates, otherNetwork: unreadable.filter((r) => r.reason === 'otherChain').length };
}

export const MOVE_HISTORY_MAX_TEXT = 2_000_000;

/**
 * parseMoves, plus each refused row exactly as it was written and why it was
 * refused (review "N1 fix check"): the caller sets these aside before it
 * writes the store again, so an unreadable row is never deleted.
 *
 * `own` is true for this app's own store (audit MON-8, DECISIONS 194): a final
 * state and a known delivery reference are kept, so a reload neither shows
 * finished moves as unfinished nor locks the Move screen behind a read of an
 * old block. Rows in progress without a delivery reference still start again
 * from the sending network, and imported files always do.
 */
export function parseMovesKeeping(text: string, net: Readonly<PolkadexNetworkConfig>, own = false): { records: MoveRecord[]; rejected: number; duplicates: number; unreadable: Array<{ raw: string; reason: UnreadableReason }> } {
  let input: unknown;
  try { if (text.length > MOVE_HISTORY_MAX_TEXT) throw new Error('size'); input = JSON.parse(text); }
  catch { return { records: [], rejected: 1, duplicates: 0, unreadable: [{ raw: text, reason: reasonOf(text, net.genesisHash, MOVE_HISTORY_MAX_TEXT) }] }; }
  const rows = Array.isArray(input) ? input : [input];
  // The text of each row as stored: the array's items, or the whole text for the older single record.
  const raws = Array.isArray(input) ? jsonItems(text)! : [text];
  const records: MoveRecord[] = []; let rejected = 0;
  const unreadable: Array<{ raw: string; reason: UnreadableReason }> = [];
  for (const [i, r] of rows.entries()) {
    if (!readable(r, net)) { rejected++; unreadable.push({ raw: raws[i]!, reason: reasonOf(raws[i]!, net.genesisHash) }); continue; }
    const clean = cleanMove(r, own);
    if (!records.some((v) => v.id === clean.id)) records.push(clean);
  }
  return { records, rejected, duplicates: rows.length - rejected - records.length, unreadable };
}

/** Field by field: true when this build can track the row. */
function readable(r: unknown, net: Readonly<PolkadexNetworkConfig>): r is Record<string, any> {
  if (!object(r) || !object(r.form) || !object(r.route)) return false;
  if (r.timeoutSeconds !== undefined && r.timeoutSeconds !== null && !validMoveWindow(r.timeoutSeconds)) return false;
  const f = r.form, p = r.route, incoming = f.direction === 'in';
  if (r.network !== net.genesisHash || typeof r.id !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(r.id)
    || !states.has(r.state) || !count(r.created) || !count(r.firstBlock) || typeof r.approval !== 'boolean'
    || (!incoming && f.direction !== 'out') || !['PDEX', 'USDT'].includes(f.asset)
    || typeof f.text !== 'string' || f.text.length > 100 || typeof f.recipient !== 'string' || f.recipient.length > 60
    || typeof r.amount !== 'string' || !amount.test(r.amount) || typeof r.received !== 'string' || !amount.test(r.received)
    || typeof r.callHex !== 'string' || !bytes.test(r.callHex) || r.callHex.length > 10000
    || (r.hash !== null && (typeof r.hash !== 'string' || !isTxReference(r.hash)))
    || (r.commitment !== null && (typeof r.commitment !== 'string' || !isTxReference(r.commitment)))
    || p.asset !== f.asset || p.assetId !== savedMoveAssetId(net, f.asset)
    || p.localDecimals !== net.assets[f.asset as 'PDEX' | 'USDT']?.decimals
    || !count(p.evmDecimals) || p.evmDecimals > 30 || !count(p.spec)
    || !evmAddress(p.contract) || !localAddress(p.collector)
    || typeof p.tokenFee !== 'string' || !amount.test(p.tokenFee)
    || !(incoming ? evmAddress(r.sender) && localAddress(r.recipient) : localAddress(r.sender) && evmAddress(r.recipient))) {
    return false;
  }
  if (incoming) {
    const tx = r.evmTx;
    if (!object(tx) || tx.from !== r.sender || !evmAddress(tx.to) || tx.data !== r.callHex
      || typeof tx.value !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(tx.value)) return false;
  } else if (r.evmTx !== null || r.approval) return false;
  if (r.ended !== undefined && (!['notSent', 'cancelled'].includes(r.ended) || r.state !== 'failed')) return false;
  // Audit MON-10: only a move in has an Ethereum nonce or a replacement; a
  // cancelled one names the transaction that took its nonce and keeps its own.
  const rep = r.replacement;
  if (r.evmNonce !== undefined && (!incoming || !object(r.evmNonce) || !count(r.evmNonce.nonce) || !count(r.evmNonce.since))) return false;
  if (rep !== undefined && (!incoming || !object(rep) || typeof rep.original !== 'string' || !isTxReference(rep.original)
    || (rep.by !== null && (typeof rep.by !== 'string' || !isTxReference(rep.by))) || (r.hash !== rep.original && r.hash !== rep.by))) return false;
  if (r.ended === 'cancelled' && (!rep || rep.by === null || r.hash !== rep.original)) return false;
  // An unreadable move names where it was found (audit MON-12), and only it does.
  if ((r.state === 'unreadable') !== (r.sourceBlock !== undefined) || (r.sourceBlock !== undefined && !count(r.sourceBlock))) return false;
  const sell = sellOf(r.sell);
  return !(sell === undefined || (sell && (incoming || f.asset !== 'USDT')));
}

/** The state a readable row resumes in: see parseMovesKeeping. */
function resumeState(r: Record<string, any>, own: boolean): MoveRecord['state'] {
  if (!r.hash) return r.state === 'failed' ? 'failed' : 'unknown';
  if (own && (finalMove(r as MoveRecord) || (r.state === 'delivery' && r.commitment))) return r.state;
  return 'source';
}

/** The tracked copy of a readable row. */
function cleanMove(r: Record<string, any>, own: boolean): MoveRecord {
  const f = r.form, p = r.route, incoming = f.direction === 'in', sell = sellOf(r.sell, own) as SellFacts | null, state = resumeState(r, own);
  const clean: MoveRecord = {
    id: r.id, network: r.network, // A typed recipient that is not exactly 20 bytes never returns to the form.
    form: { direction: f.direction, asset: f.asset, text: f.text, recipient: evmAddress(f.recipient) ? f.recipient : '' },
    sender: r.sender, recipient: r.recipient, amount: r.amount, received: r.received,
    route: { asset: p.asset, assetId: p.assetId, contract: p.contract, localDecimals: p.localDecimals, evmDecimals: p.evmDecimals,
      tokenFee: BigInt(p.tokenFee), collector: p.collector, spec: p.spec },
    created: r.created, firstBlock: r.firstBlock, hash: r.hash, commitment: own && state !== 'source' && state !== 'unknown' ? r.commitment : null, callHex: r.callHex, approval: r.approval,
    evmTx: incoming ? { from: r.evmTx.from, to: r.evmTx.to, data: r.evmTx.data, value: r.evmTx.value } : null,
    state, sell,
    timeoutSeconds: r.approval ? null : r.timeoutSeconds ?? null,
    // How a failed move ended is kept while it is still the saved state, in this app's own store
    // only: an imported file cannot prove that nothing was sent (review S2 L6, DECISIONS 212).
    // An imported file cannot retire an incoming receipt.
    ...(own && incoming && state === 'delivered' && r.swapCompleted === true ? { swapCompleted: true as const } : {}),
    ...(own && r.ended && state === 'failed' ? { ended: r.ended } : {}),
    ...(state === 'unreadable' ? { sourceBlock: r.sourceBlock } : {}),
    // A reference typed in and verified stays changeable (audit UI-2); only true is kept.
    ...(r.entered === true ? { entered: true } : {}),
    ...(r.evmNonce ? { evmNonce: { nonce: r.evmNonce.nonce, since: r.evmNonce.since } } : {}),
    ...(r.replacement ? { replacement: { original: r.replacement.original, by: r.replacement.by } } : {}),
  };
  // Imports must prove the reference again. Ignore bad link data without dropping the move.
  if (own && clean.hash && r.finalSource) {
    const block = confirmedBlock(clean, r.finalSource);
    if (block !== undefined) clean.finalSource = { hash: clean.hash, block };
  }
  return clean;
}

/** firstBlock starts the search. Only a final read of the same reference can locate the transaction. */
function validPosition(r: MoveRecord, block: unknown): number | undefined {
  return count(block) && block > 0 && block >= r.firstBlock ? block : undefined;
}

function confirmedBlock(r: MoveRecord, pos: MoveRecord['finalSource']): number | undefined {
  if (!pos || pos.hash !== r.hash || r.form.direction !== 'out' || r.ended) return undefined;
  if (!['delivery', 'delivered', 'failed'].includes(r.state)) return undefined;
  return validPosition(r, pos.block);
}

export function finalMoveBlock(r: MoveRecord): number | undefined {
  return r.state === 'unreadable' ? validPosition(r, r.sourceBlock) : confirmedBlock(r, r.finalSource);
}

export function encodeMoves(records: readonly MoveRecord[]): string {
  return JSON.stringify(records, (_, v) => typeof v === 'bigint' ? v.toString() : v);
}
