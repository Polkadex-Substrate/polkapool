// Lifecycle of one Polkadex transaction (LLD 3.9). Pure reducer, import-free.
//
// Success is decided from the extrinsic's own events, never from inclusion
// (explorer F-056): the chain layer reads the events of our extrinsic only and
// reports an `outcome` with the InBlock / Finalized step. Retracted is not a
// failure (the block was reorganised away; the transaction is back in the
// pool). An explicit mortal era makes "dropped" decidable: once the era has
// expired without inclusion the transaction can never land.

export type TxStateName =
  | 'built' | 'signing' | 'rejected' | 'broadcast' | 'inBlock' | 'finalized'
  | 'failed' | 'invalid' | 'dropped' | 'unconfirmed';

export const TERMINAL_STATES: readonly TxStateName[] = Object.freeze(['rejected', 'finalized', 'failed', 'invalid', 'dropped']);

export interface TxFailure { code: string; detail?: string }

export type TxOutcome = { ok: true } | { ok: false; failure: TxFailure };

export type PoolStatus = 'Future' | 'Ready' | 'Broadcast' | 'Retracted' | 'Dropped' | 'Usurped' | 'Invalid' | 'FinalityTimeout';

export type TxEvent =
  | { type: 'openWallet' }
  | { type: 'walletRejected' }
  | { type: 'thrown'; failure: TxFailure }
  | { type: 'pool'; status: PoolStatus; detail?: string }
  | { type: 'inBlock'; blockHash: string; outcome: TxOutcome }
  | { type: 'finalized'; blockHash: string; outcome: TxOutcome }
  | { type: 'eraExpired' }
  | { type: 'disconnected' }
  | { type: 'recheck'; result: { found: true; finalized: boolean; blockHash: string; outcome: TxOutcome } | { found: false; eraExpired: boolean } };

export interface TxState {
  name: TxStateName;
  blockHash?: string;
  failure?: TxFailure;
  /** true when the last event did not apply in this state (kept for tests and logs). */
  ignored?: boolean;
}

export const initialTx = (): TxState => ({ name: 'built' });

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
  return outcome.ok ? next(okState, { blockHash }) : next('failed', { blockHash, failure: outcome.failure });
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
    case 'pool': {
      const st = e.status;
      if (st === 'Future' || st === 'Ready' || st === 'Broadcast') {
        return PRE_INCLUSION.includes(s.name) ? next('broadcast') : ignore(s);
      }
      if (st === 'Retracted') return s.name === 'inBlock' ? next('broadcast') : ignore(s);
      if (st === 'Invalid') {
        return PRE_INCLUSION.includes(s.name)
          ? next('invalid', { failure: { code: 'pool.Invalid', ...(e.detail ? { detail: e.detail } : {}) } })
          : ignore(s);
      }
      if (st === 'Dropped' || st === 'Usurped') {
        if (PRE_INCLUSION.includes(s.name)) return next('dropped', { failure: { code: `pool.${st}` } });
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
      return s.name === 'broadcast' ? next('dropped', { failure: { code: 'era.Expired' } }) : ignore(s);
    case 'disconnected':
      return s.name === 'inBlock' ? next('unconfirmed', s.blockHash ? { blockHash: s.blockHash } : {}) : ignore(s);
    case 'recheck': {
      if (s.name !== 'broadcast' && s.name !== 'inBlock' && s.name !== 'unconfirmed') return ignore(s);
      const r = e.result;
      if (r.found) return applyOutcome(r.blockHash, r.outcome, r.finalized ? 'finalized' : 'inBlock');
      if (r.eraExpired && s.name === 'broadcast') return next('dropped', { failure: { code: 'era.Expired' } });
      return ignore(s);
    }
  }
}

/** Replays a list of events from `built` (used for reload resume and tests). */
export function replay(events: readonly TxEvent[], from: TxState = initialTx()): TxState {
  return events.reduce(txStep, from);
}
