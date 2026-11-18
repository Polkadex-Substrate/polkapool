// What the tracker line says for each lifecycle state (LLD 3.9 "User sees").
// Import-free. Words come from the copy file by key; 'tone' lets the UI pick
// a colour without the colour being the only signal (the words always say it).
//
// A retraction (the block holding the transaction was replaced) is not a
// failure: the state returns to "Sent" and the line says it is waiting to be
// included again. An expired era before inclusion is "dropped".

import type { TxState } from '../lifecycle/txMachine.ts';
import { mapFailureCode, type UserError } from '../errors/polkadexErrors.ts';

export type Tone = 'neutral' | 'progress' | 'success' | 'error';

export interface TxLine {
  copyKey: string;
  secondKey?: string;
  tone: Tone;
  terminal: boolean;
  error: UserError | null;
}

export function txLine(s: TxState, retracted: boolean): TxLine {
  switch (s.name) {
    case 'built': return { copyKey: 'tx.ready', tone: 'neutral', terminal: false, error: null };
    case 'signing': return { copyKey: 'tx.waitingWallet', tone: 'progress', terminal: false, error: null };
    case 'broadcast': return retracted
      ? { copyKey: 'tx.sent', secondKey: 'tx.retracted', tone: 'progress', terminal: false, error: null }
      : { copyKey: 'tx.sent', tone: 'progress', terminal: false, error: null };
    case 'inBlock': return { copyKey: 'tx.confirmed', secondKey: 'tx.confirmedSecond', tone: 'success', terminal: false, error: null };
    case 'unconfirmed':
      // Never "went through" unless ExtrinsicSuccess was read.
      if (s.note === 'outcomeUnknown') return { copyKey: 'tx.checkingChain', tone: 'neutral', terminal: false, error: null };
      if (s.note === 'sendUnknown') return { copyKey: 'tx.sendUnknown', secondKey: 'tx.sendUnknownSecond', tone: 'neutral', terminal: false, error: null };
      if (s.note === 'expiryCheck') return { copyKey: 'tx.expiryCheck', secondKey: 'tx.expiryCheckSecond', tone: 'progress', terminal: false, error: null };
      if (s.note === 'noHash') return { copyKey: 'tx.checkWallet', tone: 'neutral', terminal: false, error: null };
      if (s.note === 'failedInBlock') return { copyKey: 'tx.failedInBlock', secondKey: 'tx.failedInBlockSecond', tone: 'neutral', terminal: false, error: null };
      return { copyKey: 'tx.unconfirmed', tone: 'neutral', terminal: false, error: null };
    case 'finalized': return { copyKey: 'tx.done', tone: 'success', terminal: true, error: null };
    case 'rejected':
    case 'failed':
    case 'invalid':
    case 'dropped': {
      const code = s.failure?.code ?? (s.name === 'rejected' ? 'wallet.Rejected' : s.name === 'dropped' ? 'pool.Dropped' : 'pool.Invalid');
      const err = mapFailureCode(code);
      // A cancelled approval is neutral, not an error (LLD 3.9, UX rule 4.4).
      const tone: Tone = s.name === 'rejected' ? 'neutral' : 'error';
      return { copyKey: err.main, ...(err.second ? { secondKey: err.second } : {}), tone, terminal: true, error: err };
    }
  }
}

/** True when the swap went through (ExtrinsicSuccess read), whether or not the final confirmation has arrived. */
export function txSucceeded(s: TxState): boolean {
  return s.name === 'inBlock' || s.name === 'finalized' || (s.name === 'unconfirmed' && s.note === undefined);
}
