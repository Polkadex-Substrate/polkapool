// Submit and track one Polkadex transaction (port of the explorer's
// tx-submit rules, LLD 3.3, 3.9). Emits core lifecycle events; the reducer in
// core/lifecycle/txMachine.ts decides the state.
//
// - withSignedTransaction: true lets wallets that compute the metadata hash
//   (Nova) return a signed transaction; allowCallDataAlteration: false makes
//   the library refuse one whose call differs from what we built, and
//   checkedSigner refuses one with another account, era, tip, nonce, fee asset or metadata mode too.
// - An explicit mortal era makes "dropped" decidable, counted from the first
//   block of the era the library signed with, not from the app's own read.
// - Natives (timers, head subscriptions) are injected and called unbound.

import type { TxEvent, TxOutcome } from '../core/lifecycle/txMachine.ts';
import { classifyPoolRejection, isTransportFailure, isWalletRejection, WALLET_TIMEOUT, WALLET_CHANGED } from '../core/errors/polkadexErrors.ts';
import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import { outcomeFromEvents, type EventRecordLike } from './events.ts';
import type { TypeRegistry } from '@polkadot/types';
import type { SignerPayloadRaw, SignerResult } from '@polkadot/types/types';
import { u8aToHex } from '@polkadot/util';
import { allExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import { unsignableExtensions } from './txExtensions.ts';
import { METADATA_HASH_CODE } from './metadataHash.ts';

/** The transaction extensions @polkadot/types has its own encoding for. */
export const LIBRARY_EXTENSIONS: readonly string[] = Object.freeze(Object.keys(allExtensions));
/** Failure code when the runtime has an extension this app cannot sign for (FR-W5). */
export const UNKNOWN_EXTENSION_CODE = 'sign.UnknownExtension';

export interface SubmitOptions {
  feeAsset: AssetKindJson | null; // null = PDEX
  mortalityBlocks: number;
  /**
   * Only for a wallet that signs with CheckMetadataHash mode 1 (S9-2,
   * DECISIONS 258): gives the connected runtime's metadata hash. Absent: mode 0
   * and no hash, as for every wallet today.
   */
  metadataHash?: () => Promise<string>;
}

/** The signAndSend options. Without `metadataHash` they are exactly the mode 0 options; with it, mode 1 and that hash are added. */
export function signAndSendOptions(signer: unknown, o: SubmitOptions, metadataHash?: string): Record<string, unknown> {
  const opts: Record<string, unknown> = {
    signer,
    withSignedTransaction: true,
    allowCallDataAlteration: false,
    era: o.mortalityBlocks,
    tip: 0n,
  };
  if (o.feeAsset !== null) opts.assetId = o.feeAsset;
  if (metadataHash !== undefined) { opts.mode = 1; opts.metadataHash = metadataHash; }
  return opts;
}

/** What the wallet was asked to sign: the library's SignerPayloadJSON (hex fields; assetId null for PDEX). */
export interface AskedPayload { version: number; address: string; blockNumber: string; era: string; tip: string; nonce: string; assetId: string | null; mode?: number; method: string }

interface OptionLike { isSome: boolean; toHex(): string }

/** The fields of a decoded signed transaction that must equal the payload, and its hash. */
export interface SignedFields {
  signer: { toString(): string };
  era: { toHex(): string };
  tip: { toString(): string };
  nonce: { toString(): string };
  assetId?: OptionLike; // absent on a runtime without ChargeAssetTxPayment
  mode: { toNumber(): number };
  method: { toHex(): string };
  hash: { toHex(): string };
}

type Decoder = { createType(type: string, value: unknown): unknown };

/** Where a wallet's own signed transaction differs from the payload it was asked to sign (DECISIONS 260); empty when it differs nowhere. */
export function walletChanges(registry: Decoder, asked: AskedPayload, tx: SignedFields): string[] {
  // The payload carries the fee asset as the library writes it, an Option<TAssetConversion>, so the transaction's is put the same way.
  // No fee asset field (a runtime without ChargeAssetTxPayment) is the native fee, as the library reads it.
  const fee = tx.assetId?.isSome ? (registry.createType('Option<TAssetConversion>', tx.assetId.toHex()) as OptionLike).toHex() : null;
  // The account by its bytes, so the same account under another SS58 prefix is the same.
  const account = (a: string) => (registry.createType('AccountId', a) as { toHex(): string }).toHex();
  const same: Array<[string, boolean]> = [
    ['account', account(tx.signer.toString()) === account(asked.address)],
    ['era', tx.era.toHex() === asked.era],
    ['tip', BigInt(tx.tip.toString()) === BigInt(asked.tip)],
    ['nonce', BigInt(tx.nonce.toString()) === BigInt(asked.nonce)],
    ['fee asset', fee === asked.assetId],
    // CheckMetadataHash encodes the mode in the extrinsic. The hash is additional signed data.
    ['metadata mode', tx.mode.toNumber() === asked.mode],
    ['call', tx.method.toHex() === asked.method],
  ];
  return same.filter(([, kept]) => !kept).map(([field]) => field);
}

/** The first block of the era a signing payload carries (its signing header); null without a payload or for an immortal era. */
export function eraStart(registry: Decoder, p: AskedPayload | undefined): number | null {
  if (!p?.era) return null;
  const era = registry.createType('ExtrinsicEra', p.era) as { isMortalEra: boolean; asMortalEra: { birth(n: bigint): number } };
  return era.isMortalEra ? era.asMortalEra.birth(BigInt(p.blockNumber)) : null;
}

class WalletTimeout extends Error {}

// Race only the extension. Once this rejects, even a late signed transaction
// cannot reach the SDK. Never time out the subsequent network submission.
async function walletReply(reply: Promise<SignerResult>): Promise<SignerResult> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new WalletTimeout()), 60_000);
  });
  try { return await Promise.race([reply, deadline]); }
  finally { clearTimeout(timer!); }
}

interface WalletSigner {
  signPayload?(p: AskedPayload): Promise<SignerResult>;
  signRaw?(p: SignerPayloadRaw): Promise<SignerResult>;
  update?(id: number, status: unknown): void;
}

/**
 * What runs when the extension is about to be asked (issue #202). The library reads the nonce, header and runtime
 * version after the app's own checks, so they run again here, with nothing awaited before the extension call.
 */
export interface ExtensionHooks {
  /** The operation's last authorization and cancellation check. A throw refuses the request: the extension is never asked. */
  check?(): void;
  /** The extension is handed the request now; only from here can its outcome be uncertain. */
  requested?(): void;
}

/**
 * The wallet's signer with one rule added (DECISIONS 260): a signed transaction
 * it hands back must keep the account, era, tip, nonce, fee asset, metadata mode and call it was asked
 * for, or signing throws, so the library sends nothing, and `onChanged` gets the
 * fields. One that keeps them gives `onKept` the hash of the bytes the library sends.
 * Before the wallet is asked, `onEraStart` gets the first block of the era it signs.
 * Through either signing method, `hooks.check` runs first and `hooks.requested` right before the extension call.
 */
export function checkedSigner(
  signer: unknown, registry: unknown, onKept: (hash: string) => void, onChanged: (fields: string[]) => void, onEraStart: (block: number) => void = () => {},
  hooks: ExtensionHooks = {},
): unknown {
  const s = signer as WalletSigner | null;
  if (!s || (typeof s.signPayload !== 'function' && typeof s.signRaw !== 'function')) {
    const refuse = async (): Promise<never> => {
      hooks.check?.();
      throw new Error('No wallet signing method');
    };
    return { signPayload: refuse, signRaw: refuse };
  }
  return {
    async signPayload(asked: AskedPayload) {
      hooks.check?.();
      const reviewed = { ...asked }; // copied first: the wallet is handed the object itself and may edit it
      const start = eraStart(registry as Decoder, reviewed);
      if (start !== null) onEraStart(start);
      if (typeof s.signPayload !== 'function') {
        // Match SignerPayload.toRaw(): encode the method without a length prefix.
        const payload = (registry as TypeRegistry).createType('ExtrinsicPayload', asked, { version: asked.version });
        const data = u8aToHex(payload.toU8a({ method: true }));
        hooks.requested?.();
        const { id, signature } = await walletReply(s.signRaw!({ address: asked.address, data, type: 'payload' }));
        return { id, signature };
      }
      hooks.requested?.();
      // The SDK reads the result again. Hand it the same immutable bytes we check here.
      const { id, signature, signedTransaction: raw } = await walletReply(s.signPayload(asked));
      if (!raw) return { id, signature }; // empty or null is a signature only
      const signedTransaction = typeof raw === 'string' ? raw : u8aToHex(raw);
      let changed: string[], hash = '';
      try {
        const tx = (registry as Decoder).createType('Extrinsic', signedTransaction) as SignedFields;
        changed = walletChanges(registry as Decoder, reviewed, tx);
        hash = tx.hash.toHex();
      } catch { changed = ['transaction']; } // bytes that do not decode are not the reviewed transaction
      if (changed.length) { onChanged(changed); throw new Error(`the wallet changed the transaction: ${changed.join(', ')}`); }
      onKept(hash);
      return { id, signature, signedTransaction };
    },
    ...(s.signRaw ? { async signRaw(p: SignerPayloadRaw) { hooks.check?.(); hooks.requested?.(); return walletReply(s.signRaw!(p)); } } : {}),
    ...(s.update ? { update: s.update.bind(s) } : {}),
  };
}

/** True once a transaction sent at `sentBlock` can no longer be included. */
export function eraExpired(head: number, sentBlock: number, mortalityBlocks: number): boolean {
  return head > sentBlock + mortalityBlocks;
}

export interface IncludedInfo {
  blockHash: string;
  finalized: boolean;
  /** Our extrinsic's events only (polkadot.js filters by ApplyExtrinsic index). */
  events: readonly EventRecordLike[];
}

export interface SubmitDeps {
  /**
   * The operation's last check (authorization, account, cancellation); a throw refuses. It runs before the library
   * reads its signing information and again right before the extension is asked (issue #202).
   */
  beforeWallet?(): void;
  /** The extension is handed the request: only then can the outcome be uncertain. A request refused before that never calls it. */
  onWalletRequest?(): void;
  /** Calls back with each new best head number; returns an unsubscribe. */
  subscribeHeads?(cb: (n: number) => void): Promise<() => void>;
  currentHead?(): Promise<number>;
  /**
   * Where the record's re-check window starts: the head read just before sending, then the first
   * block of the era the library signed with, read from its payload before the wallet is asked.
   */
  onSentBlock?(n: number): void;
  /** The transaction hash, as soon as the network reports one. */
  onTxHash?(hash: string): void;
  /** Each InBlock / Finalized result, so the caller can read SwapExecuted and the fee paid. */
  onIncluded?(info: IncludedInfo): void;
}

export interface ResultLike {
  txHash?: { toHex(): string };
  status: { type: string; isInBlock?: boolean; isFinalized?: boolean; asInBlock?: { toHex(): string }; asFinalized?: { toHex(): string } };
  events: readonly EventRecordLike[];
  /** The including block's number; polkadot.js gives 0 when it could not read the header. */
  blockNumber?: { toString(): string };
  /** Set by polkadot.js when it could not read the events of an included transaction. */
  internalError?: unknown;
}

/** Maps one SubmittableResult to lifecycle events. Pure apart from reading the result. */
export function eventsForResult(r: ResultLike, registry: unknown): TxEvent[] {
  const t = r.status.type;
  if (t === 'InBlock' || t === 'Finalized') {
    const hash = (t === 'InBlock' ? r.status.asInBlock : r.status.asFinalized)?.toHex() ?? '';
    const outcome: TxOutcome = r.internalError ? { ok: null, reason: 'internalError' } : outcomeFromEvents(r.events, registry).outcome;
    const number = Number(r.blockNumber?.toString());
    return [{ type: t === 'InBlock' ? 'inBlock' : 'finalized', blockHash: hash, ...(Number.isSafeInteger(number) && number > 0 ? { blockNumber: number } : {}), outcome }];
  }
  if (t === 'Future' || t === 'Ready' || t === 'Broadcast' || t === 'Retracted' || t === 'Dropped' || t === 'Usurped' || t === 'Invalid' || t === 'FinalityTimeout') {
    return [{ type: 'pool', status: t }];
  }
  return [];
}

/**
 * Maps a throw from signAndSend (wallet or RPC) to a lifecycle event.
 * `signed`: the transaction carried a signature when the throw happened, so it
 * may have reached the node. A transport failure then means "unknown", never
 * a rejection.
 */
export function eventForThrow(err: unknown, signed = false): TxEvent {
  const msg = err instanceof Error ? err.message : String(err);
  // A transport can cancel its own wait after the wallet has already approved.
  if (signed && isTransportFailure(msg)) return { type: 'sendUnknown' };
  const reason = classifyPoolRejection(msg);
  if (isWalletRejection(msg)) {
    if (!signed) return { type: 'walletRejected' };
    // After approval, only a known node refusal establishes a failure.
    if (reason === 'Other') return { type: 'sendUnknown' };
  }
  return { type: 'thrown', failure: { code: `pool.${reason}` } };
}

export interface SubmitHandle { cancelWatch(): void; done: Promise<void> }

export function submit(
  tx: {
    signAndSend(address: string, options: Record<string, unknown>, cb: (r: ResultLike) => void): Promise<() => void>;
    /** polkadot.js signs the extrinsic in place before submitting it. */
    readonly isSigned?: boolean;
    readonly hash?: { toHex(): string };
  },
  account: { address: string; signer: unknown },
  registry: unknown,
  o: SubmitOptions,
  emit: (e: TxEvent) => void,
  deps: SubmitDeps = {},
): SubmitHandle {
  const { subscribeHeads, currentHead, onSentBlock, onTxHash, onIncluded } = deps;
  let hashReported = false;
  let unsubTx: (() => void) | null = null;
  let unsubHeads: (() => void) | null = null;
  let finished = false;
  let sentBlock: number | null = null;
  let included = false;
  // DECISIONS 260: the hash of a wallet's own signed transaction, or the fields it changed.
  const own: { hash: string | null; changed: string[] | null } = { hash: null, changed: null };
  // The era is counted from its first block, which the library reads apart from currentHead (DECISIONS 260).
  const signer = checkedSigner(account.signer, registry, (h) => { own.hash = h; }, (f) => { own.changed = f; },
    (start) => { sentBlock = start; onSentBlock?.(start); }, {
      // Issue #202: a cancelled watch, a halt, an expired authorization or another account while the library read
      // its signing information refuses here, so the extension is never asked.
      check: () => {
        if (finished) throw new Error('Cancelled before wallet approval');
        deps.beforeWallet?.();
      },
      requested: () => { deps.onWalletRequest?.(); },
    });

  const stop = (): void => {
    finished = true;
    if (unsubTx) { try { unsubTx(); } catch { /* ignore */ } unsubTx = null; }
    if (unsubHeads) { try { unsubHeads(); } catch { /* ignore */ } unsubHeads = null; }
  };

  // FR-W5: never sign over a layout the library would get wrong. Checked
  // before the wallet is asked, so nothing is signed and nothing is spent.
  const unknown = unsignableExtensions(registry, LIBRARY_EXTENSIONS, allExtensions);
  if (unknown.length) {
    console.error(`[polkapool] not signing: the network's transaction extensions ${unknown.join(', ')} are unknown to this app`);
    emit({ type: 'thrown', failure: { code: UNKNOWN_EXTENSION_CODE } });
    return { cancelWatch: () => {}, done: Promise.resolve() };
  }
  emit({ type: 'openWallet' });
  const done = (async () => {
    // S9-2: a mode 1 wallet needs the runtime's metadata hash. No hash, no
    // signature: refused before the wallet is asked, nothing signed or spent.
    let metadataHash: string | undefined;
    if (o.metadataHash) {
      try {
        metadataHash = await o.metadataHash();
        if (finished) return;
        if (!/^0x[0-9a-f]{64}$/.test(metadataHash)) throw new Error(`not a 32-byte hash: ${metadataHash}`);
      } catch (err) {
        if (finished) return;
        console.error(`[polkapool] not signing: the metadata hash this wallet signs with cannot be computed (${err instanceof Error ? err.message : String(err)})`);
        emit({ type: 'thrown', failure: { code: METADATA_HASH_CODE } });
        stop();
        return;
      }
    }
    try {
      if (currentHead) {
        sentBlock = await currentHead();
        if (finished) return;
        onSentBlock?.(sentBlock);
      }
      // Refused here, the library reads nothing; it is checked again when the extension is asked.
      deps.beforeWallet?.();
      unsubTx = await tx.signAndSend(account.address, signAndSendOptions(signer, o, metadataHash), (r) => {
        if (finished) return;
        if (!hashReported && r.txHash && onTxHash) {
          try { onTxHash(own.hash ?? r.txHash.toHex()); hashReported = true; } catch { /* ignore */ }
        }
        for (const e of eventsForResult(r, registry)) {
          if (e.type === 'inBlock' || e.type === 'finalized') {
            included = true;
            try { onIncluded?.({ blockHash: e.blockHash, finalized: e.type === 'finalized', events: r.events }); } catch { /* a reader bug must not stop tracking */ }
          }
          // A retraction takes the transaction out of its block; it may land
          // nowhere, so the era check must be able to fire again.
          if (e.type === 'pool' && e.status === 'Retracted') included = false;
          emit(e);
          // A failure in a block that is not final, or this node's pool letting the
          // transaction go, settles nothing: keep watching (audit MON-5, MON-6).
          const terminal = (e.type === 'finalized') || (e.type === 'pool' && e.status === 'Invalid');
          if (terminal) stop();
        }
      });
      // The callback can finish the watch before signAndSend resolves.
      if (finished && unsubTx) { const u: () => void = unsubTx; unsubTx = null; try { u(); } catch { /* ignore */ } }
      if (subscribeHeads && sentBlock !== null && !finished) {
        const sb = sentBlock;
        unsubHeads = await subscribeHeads((n) => {
          if (finished || included) return;
          if (eraExpired(n, sb, o.mortalityBlocks)) { emit({ type: 'eraExpired' }); stop(); }
        });
        // Cancellation or finalization can finish the watch while subscription setup is pending.
        if (finished && unsubHeads) { const u: () => void = unsubHeads; unsubHeads = null; try { u(); } catch { /* ignore */ } }
      }
    } catch (err) {
      if (!finished && own.changed) {
        console.error(`[polkapool] not sending: the wallet handed back a transaction with another ${own.changed.join(', ')} than the one reviewed`);
        emit({ type: 'thrown', failure: { code: WALLET_CHANGED.code } });
        stop();
      } else if (!finished) {
        const signed = tx.isSigned === true;
        const event: TxEvent = err instanceof WalletTimeout && !signed
          ? { type: 'thrown', failure: { code: WALLET_TIMEOUT.code } }
          : eventForThrow(err, signed);
        // The hash the library would have reported, so Activity and the
        // by-hash check can find the transaction if it did go out. A node
        // refusal after the approval keeps it too: the sending window then
        // decides it (audit MON-9).
        if (signed && !hashReported && onTxHash && tx.hash) {
          try { onTxHash(own.hash ?? tx.hash.toHex()); hashReported = true; } catch { /* ignore */ }
        }
        emit(event);
        stop();
      }
    }
  })();
  return { cancelWatch: stop, done };
}
