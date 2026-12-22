// Chain errors to plain copy keys (LLD 3.12, Appendix A). Import-free.
//
// Returns copy KEYS, not text: the words live in src/copy/en.ts (one file,
// banned-words lint). A unit test checks every key used here exists there,
// and that every error variant of the pallets this app calls (read from the
// committed 393 metadata snapshot and the testnet 394 capture) has an explicit
// entry.

export type Spent = 'nothing' | 'feeOnly' | 'unknown';
export type UserAction = 'retry' | 'review' | 'addFunds' | 'switchChain' | 'support' | 'wait';

export interface UserError {
  main: string; // copy key
  second?: string; // copy key
  spent: Spent;
  action?: UserAction;
  code: string; // stable machine code for support, e.g. assetConversion.Overflow
}

export type DispatchErrorInput =
  | { kind: 'Module'; section: string; name: string }
  | { kind: 'Token'; name: string }
  | { kind: 'Arithmetic'; name: string }
  | { kind: 'Other'; name: string };

interface Entry { main: string; second?: string; action?: UserAction }

const E = (main: string, second?: string, action?: UserAction): Entry => ({
  main, ...(second ? { second } : {}), ...(action ? { action } : {}),
});

const PRICE_MOVED = E('err.priceMoved.main', 'err.priceMoved.second', 'review');
const NO_POOL = E('err.noPool.main', 'err.noPool.second', 'wait');
const ADD_PRICE_MOVED = E('err.addPriceMoved.main', 'err.addPriceMoved.second', 'review');
const REMOVE_PRICE_MOVED = E('err.removePriceMoved.main', 'err.removePriceMoved.second', 'review');
const ADD_MISMATCH = E('err.addMismatch.main', 'err.addMismatch.second', 'review');
const OUT_OF_DATE = E('err.appOutOfDate.main', 'err.appOutOfDate.second', 'support');
const BELOW_MINIMUM = E('err.belowMinimum.main', 'err.belowMinimum.second', 'review');
const NOT_ENOUGH = E('err.notEnough.main', 'err.notEnough.second', 'addFunds');
const KEEP_MIN = E('err.keepMin.main', 'err.keepMin.second', 'review');
const FROZEN = E('err.frozen.main');
const UNKNOWN_TOKEN = E('err.unknownToken.main');
const CANNOT_HOLD = E('err.cannotHold.main', 'err.cannotHold.second');
const TOKEN_PAUSED = E('err.tokenPaused.main', 'err.tokenPaused.second', 'wait');
const ARITH = E('err.arith.main', 'err.arith.second', 'review');
const UNEXPECTED = E('err.unexpected.main', 'err.unexpected.second', 'support');
const MOVE_NOT_SET_UP = E('err.moveNotSetUp.main', 'err.moveNotSetUp.second', 'wait');
const MOVE_FAILED = E('err.moveFailed.main', 'err.moveFailed.second', 'retry');

/** Explicit entries; every key is "section.Name" as polkadot.js reports it. */
export const DISPATCH_ERROR_TABLE: Readonly<Record<string, Entry>> = Object.freeze({
  // assetConversion (all 23 variants in testnet 393)
  'assetConversion.ProvidedMinimumNotSufficientForSwap': PRICE_MOVED,
  'assetConversion.ProvidedMaximumNotSufficientForSwap': PRICE_MOVED,
  'assetConversion.PoolNotFound': NO_POOL,
  'assetConversion.ZeroLiquidity': NO_POOL,
  'assetConversion.AmountOutTooHigh': E('err.amountOutTooHigh.main', 'err.amountOutTooHigh.second', 'review'),
  'assetConversion.Overflow': E('err.overflow.main', 'err.overflow.second', 'review'),
  'assetConversion.ReserveLeftLessThanMinimal': E('err.reserveLeft.main', 'err.reserveLeft.second', 'review'),
  'assetConversion.InsufficientLiquidityMinted': E('err.shareTooSmall.main', 'err.shareTooSmall.second', 'review'),
  'assetConversion.AssetOneDepositDidNotMeetMinimum': ADD_PRICE_MOVED,
  'assetConversion.AssetTwoDepositDidNotMeetMinimum': ADD_PRICE_MOVED,
  'assetConversion.AmountOneLessThanMinimal': ADD_PRICE_MOVED,
  'assetConversion.AmountTwoLessThanMinimal': ADD_PRICE_MOVED,
  'assetConversion.AssetOneWithdrawalDidNotMeetMinimum': REMOVE_PRICE_MOVED,
  'assetConversion.AssetTwoWithdrawalDidNotMeetMinimum': REMOVE_PRICE_MOVED,
  'assetConversion.OptimalAmountLessThanDesired': ADD_MISMATCH,
  'assetConversion.WrongDesiredAmount': ADD_MISMATCH,
  'assetConversion.ZeroAmount': E('err.zeroAmount.main', undefined, 'review'),
  'assetConversion.InvalidAssetPair': OUT_OF_DATE,
  'assetConversion.InvalidPath': OUT_OF_DATE,
  'assetConversion.NonUniquePath': OUT_OF_DATE,
  'assetConversion.IncorrectPoolAssetId': OUT_OF_DATE,
  'assetConversion.PoolExists': OUT_OF_DATE,
  'assetConversion.BelowMinimum': BELOW_MINIMUM,

  // balances (all 12 variants in 393)
  'balances.VestingBalance': NOT_ENOUGH,
  'balances.LiquidityRestrictions': FROZEN,
  'balances.InsufficientBalance': NOT_ENOUGH,
  'balances.ExistentialDeposit': BELOW_MINIMUM,
  'balances.Expendability': KEEP_MIN,
  'balances.ExistingVestingSchedule': UNEXPECTED,
  'balances.DeadAccount': UNEXPECTED,
  'balances.TooManyReserves': UNEXPECTED,
  'balances.TooManyHolds': UNEXPECTED,
  'balances.TooManyFreezes': UNEXPECTED,
  'balances.IssuanceDeactivated': UNEXPECTED,
  'balances.DeltaZero': UNEXPECTED,

  // assets (all 24 variants in 393); poolAssets shares the same table below
  'assets.BalanceLow': NOT_ENOUGH,
  'assets.NoAccount': NOT_ENOUGH,
  'assets.NoPermission': UNEXPECTED,
  'assets.Unknown': UNKNOWN_TOKEN,
  'assets.Frozen': FROZEN,
  'assets.InUse': UNEXPECTED,
  'assets.BadWitness': UNEXPECTED,
  'assets.MinBalanceZero': UNEXPECTED,
  'assets.UnavailableConsumer': CANNOT_HOLD,
  'assets.BadMetadata': UNEXPECTED,
  'assets.Unapproved': UNEXPECTED,
  'assets.WouldDie': KEEP_MIN,
  'assets.AlreadyExists': UNEXPECTED,
  'assets.NoDeposit': UNEXPECTED,
  'assets.WouldBurn': KEEP_MIN,
  'assets.LiveAsset': UNEXPECTED,
  'assets.AssetNotLive': TOKEN_PAUSED,
  'assets.IncorrectStatus': UNEXPECTED,
  'assets.NotFrozen': UNEXPECTED,
  'assets.CallbackFailed': UNEXPECTED,
  'assets.BadAssetId': UNEXPECTED,
  'assets.ContainsFreezes': UNEXPECTED,
  'assets.ContainsHolds': UNEXPECTED,
  'assets.TooManyReserves': UNEXPECTED,

  // hyperFungibleToken (all 8 variants in 393, and the 3 runtime 394 adds). Move is off in M1, mapped now
  'hyperFungibleToken.UnregisteredAsset': MOVE_NOT_SET_UP,
  'hyperFungibleToken.TokenContractNotFound': MOVE_NOT_SET_UP,
  'hyperFungibleToken.PalletAddressNotFound': MOVE_NOT_SET_UP,
  'hyperFungibleToken.DecimalsNotFound': MOVE_NOT_SET_UP,
  'hyperFungibleToken.NonEvmPeerChain': MOVE_NOT_SET_UP,
  'hyperFungibleToken.ErcDecimalsBelowLocal': MOVE_NOT_SET_UP,
  'hyperFungibleToken.AssetTransferError': E('err.moveNotEnough.main', 'err.moveNotEnough.second', 'review'),
  'hyperFungibleToken.DispatchError': MOVE_FAILED,
  // Runtime 394 adds three (DECISIONS 282). The app reads the fee and the collector before a move, rounds every
  // amount to what the receiving token holds and sends no call data, so only a setting changed after the review
  // brings the first two, and a new attempt reads the settings again.
  'hyperFungibleToken.AmountNotRepresentable': MOVE_FAILED,
  'hyperFungibleToken.BridgeFeeNotSet': MOVE_NOT_SET_UP,
  'hyperFungibleToken.CallDataTooLong': UNEXPECTED,

  // sp_runtime TokenError (all variants)
  'token.FundsUnavailable': NOT_ENOUGH,
  'token.OnlyProvider': KEEP_MIN,
  'token.BelowMinimum': BELOW_MINIMUM,
  'token.CannotCreate': CANNOT_HOLD,
  'token.UnknownAsset': UNKNOWN_TOKEN,
  'token.Frozen': FROZEN,
  'token.Unsupported': UNEXPECTED,
  'token.CannotCreateHold': UNEXPECTED,
  'token.NotExpendable': KEEP_MIN,
  'token.Blocked': FROZEN,

  // sp_runtime ArithmeticError (all variants)
  'arithmetic.Underflow': ARITH,
  'arithmetic.Overflow': ARITH,
  'arithmetic.DivisionByZero': ARITH,
});

/** The sections whose every error variant must have an explicit entry. */
export const COMPLETE_SECTIONS: readonly string[] = Object.freeze(['assetConversion', 'assets', 'balances', 'hyperFungibleToken']);

function keyOf(e: DispatchErrorInput): string {
  switch (e.kind) {
    case 'Module': return `${e.section === 'poolAssets' ? 'assets' : e.section}.${e.name}`;
    case 'Token': return `token.${e.name}`;
    case 'Arithmetic': return `arithmetic.${e.name}`;
    case 'Other': return `system.${e.name}`;
  }
}

/**
 * An error from an INCLUDED extrinsic (ExtrinsicFailed, or a failed batch
 * item): the network fee was charged, nothing else happened.
 */
export function mapDispatchError(e: DispatchErrorInput): UserError {
  const code = keyOf(e);
  const hit = DISPATCH_ERROR_TABLE[code] ?? UNEXPECTED;
  return { ...hit, spent: 'feeOnly', code: e.kind === 'Module' ? `${e.section}.${e.name}` : code };
}

export function hasExplicitEntry(section: string, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(DISPATCH_ERROR_TABLE, `${section === 'poolAssets' ? 'assets' : section}.${name}`);
}

export type PoolRejection = 'Payment' | 'BadProof' | 'Stale' | 'Future' | 'ExhaustsResources' | 'Other';

/** Rejections before inclusion (transaction pool, wallet). Nothing was spent. */
export function mapPoolRejection(r: PoolRejection): UserError {
  switch (r) {
    case 'Payment': return { main: 'err.needFee.main', second: 'err.needFee.second', spent: 'nothing', action: 'addFunds', code: 'pool.Payment' };
    case 'BadProof': return { main: 'err.badProof.main', second: 'err.badProof.second', spent: 'nothing', action: 'switchChain', code: 'pool.BadProof' };
    case 'Stale': return { main: 'err.replaced.main', spent: 'nothing', code: 'pool.Stale' };
    case 'Future': return { main: 'err.replaced.main', spent: 'nothing', code: 'pool.Future' };
    case 'ExhaustsResources': return { main: 'err.busy.main', second: 'err.busy.second', spent: 'nothing', action: 'retry', code: 'pool.ExhaustsResources' };
    case 'Other': return { main: 'err.notAccepted.main', second: 'err.notAccepted.second', spent: 'nothing', action: 'retry', code: 'pool.Other' };
  }
}

/**
 * True when an error text is the transport giving up (no answer, socket gone),
 * not the node refusing the transaction. After the transaction was signed and
 * handed to the node this says nothing about whether it was broadcast, so it
 * must never be read as "not accepted, nothing spent".
 */
export function isTransportFailure(message: string): boolean {
  return /No response received from RPC endpoint|did not answer within|socket is not connected|Not connected|disconnected from|socket (?:closed|hang up)|abnormal closure|\b1006\b|ECONNRESET|ETIMEDOUT|timed? ?out/i.test(String(message ?? ''));
}

/**
 * A signed transaction whose submit got no answer: it may or may not be on
 * the network. The person checks Activity; the app settles it by hash.
 */
export const SEND_UNKNOWN: UserError = Object.freeze({ main: 'tx.sendUnknown', second: 'tx.sendUnknownSecond', spent: 'unknown', action: 'wait', code: 'rpc.NoResponse' });

/** Reads the pool rejection out of an RPC or wallet error text (explorer THROWN patterns). */
export function classifyPoolRejection(message: string): PoolRejection {
  const m = String(message ?? '');
  if (/Inability to pay some fees|\bPayment\b/i.test(m)) return 'Payment';
  if (/bad signature|BadProof/i.test(m)) return 'BadProof';
  if (/\bStale\b|\bOutdated\b|\b1014\b|Priority is too low|temporarily banned/i.test(m)) return 'Stale';
  if (/\bFuture\b/i.test(m)) return 'Future';
  if (/ExhaustsResources|block is full/i.test(m)) return 'ExhaustsResources';
  return 'Other';
}

export const APPROVAL_INVALID: UserError = Object.freeze({ main: 'err.approvalInvalid.main', spent: 'nothing', code: 'sign.ReviewInvalid' });
export const APPROVAL_ACCOUNT: UserError = Object.freeze({ main: 'err.approvalAccount.main', spent: 'nothing', code: 'sign.AccountChanged' });
const APPROVAL_PAUSED: UserError = Object.freeze({ main: 'err.approvalPaused.main', spent: 'nothing', code: 'sign.Paused' });
const APPROVAL_STATUS: UserError = Object.freeze({ main: 'err.approvalStatus.main', spent: 'nothing', code: 'sign.StatusUnavailable' });

/** Called only after the existing authorization check has refused the request. */
export function statusRefusal(hasRecentStatus?: () => boolean): UserError {
  return hasRecentStatus?.() ? APPROVAL_PAUSED : APPROVAL_STATUS;
}

export const WALLET_REJECTED: UserError = Object.freeze({ main: 'err.walletRejected.main', spent: 'nothing', code: 'wallet.Rejected' });
export const DROPPED: UserError = Object.freeze({ main: 'err.dropped.main', second: 'err.dropped.second', spent: 'nothing', action: 'retry', code: 'pool.Dropped' });
/** Included in a block that the network then dropped, and never included again (audit MON-13). */
export const REMOVED: UserError = Object.freeze({ main: 'err.removed.main', second: 'err.dropped.second', spent: 'nothing', action: 'retry', code: 'era.Removed' });
export const REPLACED: UserError = Object.freeze({ main: 'err.replaced.main', spent: 'nothing', code: 'pool.Usurped' });

export const UNKNOWN_EXTENSION: UserError = Object.freeze({ main: 'err.unknownExtension.main', spent: 'nothing', code: 'sign.UnknownExtension' });
/** A mode 1 wallet's metadata hash could not be computed (S9-2): refused before the wallet, same advice as an unknown extension. */
export const METADATA_HASH: UserError = Object.freeze({ main: 'err.unknownExtension.main', spent: 'nothing', code: 'sign.MetadataHash' });
export const WALLET_TIMEOUT: UserError = Object.freeze({ main: 'err.walletTimeout.main', second: 'err.walletTimeout.second', spent: 'nothing', code: 'sign.WalletTimeout' });
/** The wallet handed back its own signed transaction with another era, tip, nonce, fee asset or call: not sent (DECISIONS 260). */
export const WALLET_CHANGED: UserError = Object.freeze({ main: 'err.walletChanged.main', second: 'err.walletChanged.second', spent: 'nothing', code: 'sign.WalletChanged' });

const CANCEL_RX = /cancell?ed|reject|denied|declined/i;

/** True when a wallet error means the person said no. */
export function isWalletRejection(message: string): boolean {
  return CANCEL_RX.test(String(message ?? ''));
}

const POOL_REJECTIONS: readonly PoolRejection[] = ['Payment', 'BadProof', 'Stale', 'Future', 'ExhaustsResources', 'Other'];

/**
 * A lifecycle failure code (core/lifecycle TxFailure.code) back to copy.
 * Codes: pool.<Rejection|Invalid|Dropped|Usurped>, era.Expired, era.Removed,
 * wallet.Rejected, <section>.<Name>, token.<Name>, arithmetic.<Name>.
 */
export function mapFailureCode(code: string): UserError {
  if (code === APPROVAL_INVALID.code) return APPROVAL_INVALID;
  if (code === APPROVAL_ACCOUNT.code) return APPROVAL_ACCOUNT;
  if (code === APPROVAL_PAUSED.code) return APPROVAL_PAUSED;
  if (code === APPROVAL_STATUS.code) return APPROVAL_STATUS;
  if (code === 'wallet.Rejected') return WALLET_REJECTED;
  if (code === 'pool.Dropped' || code === 'era.Expired') return DROPPED;
  if (code === REMOVED.code) return REMOVED;
  if (code === 'pool.Usurped') return REPLACED;
  if (code === UNKNOWN_EXTENSION.code) return UNKNOWN_EXTENSION;
  if (code === METADATA_HASH.code) return METADATA_HASH;
  if (code === WALLET_TIMEOUT.code) return WALLET_TIMEOUT;
  if (code === WALLET_CHANGED.code) return WALLET_CHANGED;
  if (code === 'pool.Invalid') return mapPoolRejection('Other');
  const dot = code.indexOf('.');
  const section = dot > 0 ? code.slice(0, dot) : '';
  const name = dot > 0 ? code.slice(dot + 1) : code;
  if (section === 'pool' && (POOL_REJECTIONS as readonly string[]).includes(name)) return mapPoolRejection(name as PoolRejection);
  if (section === 'token') return mapDispatchError({ kind: 'Token', name });
  if (section === 'arithmetic') return mapDispatchError({ kind: 'Arithmetic', name });
  if (section === 'system' || !section) return mapDispatchError({ kind: 'Other', name });
  return mapDispatchError({ kind: 'Module', section, name });
}

/** Every copy key this module can return, for the copy-coverage test. */
export function allErrorCopyKeys(): string[] {
  const keys = new Set<string>();
  const add = (u: { main: string; second?: string }): void => { keys.add(u.main); if (u.second) keys.add(u.second); };
  Object.values(DISPATCH_ERROR_TABLE).forEach(add);
  (['Payment', 'BadProof', 'Stale', 'Future', 'ExhaustsResources', 'Other'] as PoolRejection[]).forEach((r) => add(mapPoolRejection(r)));
  [APPROVAL_INVALID, APPROVAL_ACCOUNT, APPROVAL_PAUSED, APPROVAL_STATUS, WALLET_REJECTED, DROPPED, REMOVED, REPLACED, UNEXPECTED, SEND_UNKNOWN, UNKNOWN_EXTENSION, WALLET_TIMEOUT, WALLET_CHANGED].forEach(add);
  return [...keys].sort();
}
