// Lifecycle of one Polkadex transaction (LLD 3.9). Pure reducer, import-free.
//
// Success is decided from the extrinsic's own events, never from inclusion
// (explorer F-056): the chain layer reads the events of our extrinsic only and
// reports an `outcome` with the InBlock / Finalized step. Retracted is not a
// failure (the block was reorganised away; the transaction is back in the
// pool). An explicit mortal era makes "dropped" decidable: once the era has
// expired without inclusion in any final block the transaction can never land.

export type TxStateName =
  | 'built' | 'signing' | 'rejected' | 'broadcast' | 'inBlock' | 'finalized'
  | 'failed' | 'invalid' | 'dropped' | 'unconfirmed';

export const TERMINAL_STATES: readonly TxStateName[] = Object.freeze(['rejected', 'finalized', 'failed', 'invalid', 'dropped']);

export interface TxFailure { code: string; detail?: string }

/**
 * ok: true only when the extrinsic's own events include ExtrinsicSuccess.
 * ok: null when the events could not be read (none, or the node reported an
 * internal error): the result is unknown and is settled by a by-hash check.
 */
export type TxOutcome = { ok: true } | { ok: false; failure: TxFailure } | { ok: null; reason: 'noEvents' | 'internalError' };

/**
 * Why an 'unconfirmed' state is unconfirmed, when it is not the plain
 * "included with clean events, final confirmation not seen":
 *   outcomeUnknown  included, but its events could not be read yet
 *   noHash          the wallet never reported a transaction (Activity only)
 *   sendUnknown     signed and handed to the node, but the node never answered,
 *                   or its pool let it go (Dropped, Usurped), or the best head
 *                   passed its window: it may or may not be included (settled
 *                   by hash on final blocks, audit MON-5, MON-14)
 *   failedInBlock   failed in a block that is not final yet: the block can be
 *                   replaced and the transaction land again (audit MON-6)
 */
export type TxNote = 'outcomeUnknown' | 'noHash' | 'sendUnknown' | 'expiryCheck' | 'failedInBlock';

export type PoolStatus = 'Future' | 'Ready' | 'Broadcast' | 'Retracted' | 'Dropped' | 'Usurped' | 'Invalid' | 'FinalityTimeout';

export type TxEvent =
  | { type: 'openWallet' }
  | { type: 'walletRejected' }
  | { type: 'thrown'; failure: TxFailure }
  | { type: 'sendUnknown' }
  | { type: 'pool'; status: PoolStatus; detail?: string }
  | { type: 'inBlock'; blockHash: string; blockNumber?: number; outcome: TxOutcome }
  | { type: 'finalized'; blockHash: string; blockNumber?: number; outcome: TxOutcome }
  | { type: 'eraExpired' }
  | { type: 'disconnected' }
  | { type: 'recheck'; result: { found: true; finalized: boolean; blockHash: string; outcome: TxOutcome } | { found: false; eraExpired: boolean } };

export interface TxState {
  name: TxStateName;
  blockHash?: string;
  failure?: TxFailure;
  note?: TxNote;
  /** true when the last event did not apply in this state (kept for tests and logs). */
  ignored?: boolean;
}

export const initialTx = (): TxState => ({ name: 'built' });

/**
 * While a transaction's outcome is unknown (the socket dropped, the pool let it
 * go, its events could not be read), the screen settles it by hash again at
 * most once every this many heads (audit MON-7).
 */
export const SETTLE_EVERY_BLOCKS = 10;

/** A result read from a final block: that block can no longer be replaced. */
export const isFinal = (name: TxStateName): boolean => name === 'finalized' || name === 'failed';

export function isTerminal(s: TxState): boolean {
  return TERMINAL_STATES.includes(s.name);
}

const PRE_INCLUSION: readonly TxStateName[] = ['signing', 'broadcast'];

function ignore(s: TxState): TxState {
  return { ...s, ignored: true };
}

function next(name: TxStateName, extra: Omit<TxState, 'name' | 'ignored'> = {}): TxState {
  return { name, ...extra };
}

function applyOutcome(blockHash: string, outcome: TxOutcome, okState: TxStateName): TxState {
  if (outcome.ok === true) return next(okState, { blockHash });
  // Only a failure in a final block is terminal; a block that is not final can be replaced (audit MON-6).
  if (outcome.ok === false) return okState === 'finalized' ? next('failed', { blockHash, failure: outcome.failure }) : next('unconfirmed', { ...(blockHash ? { blockHash } : {}), note: 'failedInBlock' });
  // Included, but nothing says it went through: never shown as success.
  return next('unconfirmed', { ...(blockHash ? { blockHash } : {}), note: 'outcomeUnknown' });
}

export function txStep(s: TxState, e: TxEvent): TxState {
  if (isTerminal(s)) return ignore(s);
  switch (e.type) {
    case 'openWallet':
      return s.name === 'built' ? next('signing') : ignore(s);
    case 'walletRejected':
      return s.name === 'signing' ? next('rejected') : ignore(s);
    case 'thrown':
      // A throw while building or signing; after sending, a transport error is
      // 'disconnected', never a failure of the transaction itself.
      return s.name === 'built' || s.name === 'signing' ? next('failed', { failure: e.failure }) : ignore(s);
    case 'sendUnknown':
      // Signed and sent, no answer: never a failure, never "nothing spent".
      return PRE_INCLUSION.includes(s.name) ? next('unconfirmed', { note: 'sendUnknown' }) : ignore(s);
    case 'pool': {
      const st = e.status;
      if (st === 'Future' || st === 'Ready' || st === 'Broadcast') {
        return PRE_INCLUSION.includes(s.name) ? next('broadcast') : ignore(s);
      }
      if (st === 'Retracted') return s.name === 'inBlock' || (s.name === 'unconfirmed' && s.note === 'failedInBlock') ? next('broadcast') : ignore(s);
      if (st === 'Invalid') {
        return PRE_INCLUSION.includes(s.name)
          ? next('invalid', { failure: { code: 'pool.Invalid', ...(e.detail ? { detail: e.detail } : {}) } })
          : ignore(s);
      }
      if (st === 'Dropped' || st === 'Usurped') {
        // This node's pool let it go; another node may still include it until the era ends (audit MON-5).
        if (PRE_INCLUSION.includes(s.name)) return next('unconfirmed', { note: 'sendUnknown' });
        return s.name === 'inBlock' ? next('unconfirmed', s.blockHash ? { blockHash: s.blockHash } : {}) : ignore(s);
      }
      // FinalityTimeout: the node stopped watching. Included and clean means
      // "included, confirmation not seen yet"; before inclusion the era decides.
      return s.name === 'inBlock' ? next('unconfirmed', s.blockHash ? { blockHash: s.blockHash } : {}) : ignore(s);
    }
    case 'inBlock':
      return PRE_INCLUSION.includes(s.name) || s.name === 'inBlock' || s.name === 'unconfirmed'
        ? applyOutcome(e.blockHash, e.outcome, 'inBlock')
        : ignore(s);
    case 'finalized':
      return s.name === 'broadcast' || s.name === 'inBlock' || s.name === 'unconfirmed' || s.name === 'signing'
        ? applyOutcome(e.blockHash, e.outcome, 'finalized')
        : ignore(s);
    case 'eraExpired':
      // The best head passed the window. A reorganisation to a fork that holds the
      // transaction can still come, so this settles nothing: the by-hash check on
      // final blocks decides (recheck below, audit MON-14).
      // Its own note: the person is told it is being checked once more, not that the network failed to answer.
      return s.name === 'broadcast' ? next('unconfirmed', { note: 'expiryCheck' }) : ignore(s);
    case 'disconnected':
      // The link went after sending: the live watch is gone, so it may or may not go through (audit MON-7).
      if (s.name === 'broadcast') return next('unconfirmed', { note: 'sendUnknown' });
      return s.name === 'inBlock' ? next('unconfirmed', s.blockHash ? { blockHash: s.blockHash } : {}) : ignore(s);
    case 'recheck': {
      if (s.name !== 'broadcast' && s.name !== 'inBlock' && s.name !== 'unconfirmed') return ignore(s);
      const r = e.result;
      if (r.found) return applyOutcome(r.blockHash, r.outcome, r.finalized ? 'finalized' : 'inBlock');
      // Not found after the era: it can never land, so nothing was spent.
      if (r.eraExpired && (s.name === 'broadcast' || (s.name === 'unconfirmed' && (s.note === 'sendUnknown' || s.note === 'expiryCheck')))) return next('dropped', { failure: { code: 'era.Expired' } });
      // Seen in a block, then in none of the readable, final blocks of its window: the block was
      // reorganised away and the transaction never landed again, so nothing happened (audit MON-13).
      // eraExpired is false whenever a block was pruned or not final, which proves nothing.
      if (r.eraExpired && (s.name === 'inBlock' || (s.name === 'unconfirmed' && s.note !== 'noHash'))) return next('dropped', { failure: { code: 'era.Removed' } });
      return ignore(s);
    }
  }
}

/** Replays a list of events from `built` (used for reload resume and tests). */
export function replay(events: readonly TxEvent[], from: TxState = initialTx()): TxState {
  return events.reduce(txStep, from);
}
