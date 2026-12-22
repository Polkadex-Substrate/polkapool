// Every error variant of the pallets this app calls has an explicit entry
// (read from the committed spec 393 metadata), every entry's copy exists, and
// the ones the testnet note lists map to the Appendix A copy.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { Metadata, TypeRegistry } from '@polkadot/types';
import {
  COMPLETE_SECTIONS, DROPPED, REPLACED, WALLET_REJECTED, allErrorCopyKeys, classifyPoolRejection, hasExplicitEntry,
  isTransportFailure, isWalletRejection, mapDispatchError, SEND_UNKNOWN, mapFailureCode, mapPoolRejection,
} from '../../src/core/errors/polkadexErrors.ts';
import { COPY, hasCopy, tKey } from '../../src/copy/en.ts';

const pallet = (section: string): string => section.charAt(0).toUpperCase() + section.slice(1);

// The testnet 393 capture the suites run on, the testnet 394 capture at block 149531 (issues #101 and #191)
// and the mainnet 394 capture (test gap 5).
// The mainnet run leaves HyperFungibleToken out: its 394 errors are gap row 34, and the move screens are off on mainnet.
// The testnet 394 run checks every section, with the three HyperFungibleToken errors runtime 394 adds (issue #191).
const NO_HFT = COMPLETE_SECTIONS.filter((x) => x !== 'hyperFungibleToken');
for (const [label, file, sections] of [['393', 'metadata-393.json', COMPLETE_SECTIONS], ['testnet 394', 'metadata-394.json', COMPLETE_SECTIONS], ['mainnet 394', 'metadata-mainnet-394.json', NO_HFT]] as const) describe(`completeness against the ${label} metadata snapshot`, () => {
  const fx = JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8')) as { metadata: string };
  const registry = new TypeRegistry();
  const md = new Metadata(registry, fx.metadata as `0x${string}`);
  registry.setMetadata(md);
  const variants = (palletName: string): string[] => {
    const p = md.asLatest.pallets.find((x) => x.name.toString() === palletName);
    if (!p || p.errors.isNone) return [];
    return registry.lookup.getSiType(p.errors.unwrap().type).def.asVariant.variants.map((v) => v.name.toString());
  };
  for (const section of sections) {
    test(`every ${section} error has an explicit entry`, () => {
      const names = variants(pallet(section));
      expect(names.length, `${section} not found in metadata`).toBeGreaterThan(0);
      const missing = names.filter((n) => !hasExplicitEntry(section, n));
      expect(missing, `unmapped ${section} errors`).toEqual([]);
    });
  }
  test('poolAssets errors share the assets table', () => {
    for (const n of variants('PoolAssets')) expect(hasExplicitEntry('poolAssets', n)).toBe(true);
  });
  test('TokenError and ArithmeticError variants from the runtime types are all mapped', () => {
    const defKeys = (t: string): string[] => (registry.createType(t) as unknown as { defKeys: string[] }).defKeys;
    const tokenVariants = defKeys('SpRuntimeTokenError');
    const arithVariants = defKeys('SpArithmeticArithmeticError');
    for (const n of tokenVariants) expect(hasExplicitEntry('token', n), `token.${n}`).toBe(true);
    expect(tokenVariants.length).toBeGreaterThan(5);
    for (const n of arithVariants) expect(mapDispatchError({ kind: 'Arithmetic', name: n }).main).toBe('err.arith.main');
    expect(arithVariants.length).toBe(3);
  });
});

describe('copy coverage', () => {
  test('every copy key the error module can return exists in src/copy/en.ts', () => {
    const missing = allErrorCopyKeys().filter((k) => !hasCopy(k));
    expect(missing).toEqual([]);
  });
});

describe('the errors the testnet note lists map to Appendix A', () => {
  test.each([
    ['ProvidedMinimumNotSufficientForSwap', 'err.priceMoved.main'],
    ['ProvidedMaximumNotSufficientForSwap', 'err.priceMoved.main'],
    ['PoolNotFound', 'err.noPool.main'],
    ['ZeroLiquidity', 'err.noPool.main'],
    ['AmountOutTooHigh', 'err.amountOutTooHigh.main'],
    ['InsufficientLiquidityMinted', 'err.shareTooSmall.main'],
    ['ReserveLeftLessThanMinimal', 'err.reserveLeft.main'],
    ['Overflow', 'err.overflow.main'],
    ['BelowMinimum', 'err.belowMinimum.main'],
  ])('assetConversion.%s -> %s, fee only', (name, key) => {
    const u = mapDispatchError({ kind: 'Module', section: 'assetConversion', name });
    expect(u.main).toBe(key);
    expect(u.spent).toBe('feeOnly');
    expect(u.code).toBe(`assetConversion.${name}`);
  });
  test.each([
    ['AssetOneDepositDidNotMeetMinimum', 'added'],
    ['AssetTwoDepositDidNotMeetMinimum', 'added'],
    ['AmountOneLessThanMinimal', 'added'],
    ['AmountTwoLessThanMinimal', 'added'],
    ['AssetOneWithdrawalDidNotMeetMinimum', 'withdrawn'],
    ['AssetTwoWithdrawalDidNotMeetMinimum', 'withdrawn'],
  ])('%s names a low token amount without assuming a price move', (name, outcome) => {
    const error = mapFailureCode('assetConversion.' + name);
    expect(error).toMatchObject({ spent: 'feeOnly', action: 'review' });
    expect(tKey(error.main)).toBe('A token amount was too low. Nothing was ' + outcome + '.');
    expect(tKey(error.second!)).toBe('You paid only the network fee. Review again.');
  });
  test('token BelowMinimum and FundsUnavailable', () => {
    expect(mapDispatchError({ kind: 'Token', name: 'BelowMinimum' }).main).toBe('err.belowMinimum.main');
    expect(mapDispatchError({ kind: 'Token', name: 'FundsUnavailable' }).main).toBe('err.notEnough.main');
    expect(COPY['err.priceMoved.main']).toBe('The price moved more than your price protection. Nothing was swapped.');
  });
  test('unknown errors fall back to the support copy, fee only', () => {
    expect(mapDispatchError({ kind: 'Module', section: 'staking', name: 'Whatever' })).toMatchObject({ main: 'err.unexpected.main', spent: 'feeOnly', code: 'staking.Whatever' });
    expect(mapDispatchError({ kind: 'Other', name: 'BadOrigin' })).toMatchObject({ main: 'err.unexpected.main', code: 'system.BadOrigin' });
    expect(mapDispatchError({ kind: 'Module', section: 'poolAssets', name: 'BalanceLow' })).toMatchObject({ main: 'err.notEnough.main', code: 'poolAssets.BalanceLow' });
  });
});

describe('before inclusion: nothing spent', () => {
  test('pool rejections', () => {
    expect(mapPoolRejection('Payment')).toMatchObject({ main: 'err.needFee.main', spent: 'nothing' });
    expect(mapPoolRejection('BadProof')).toMatchObject({ main: 'err.badProof.main', spent: 'nothing' });
    expect(mapPoolRejection('Stale').main).toBe('err.replaced.main');
    expect(mapPoolRejection('Future').main).toBe('err.replaced.main');
    expect(mapPoolRejection('ExhaustsResources').main).toBe('err.busy.main');
    expect(mapPoolRejection('Other').main).toBe('err.notAccepted.main');
  });
  test('classifying RPC and wallet messages (explorer patterns)', () => {
    expect(classifyPoolRejection('1010: Invalid Transaction: Inability to pay some fees')).toBe('Payment');
    expect(classifyPoolRejection('Transaction has a bad signature')).toBe('BadProof');
    expect(classifyPoolRejection('1014: Priority is too low')).toBe('Stale');
    expect(classifyPoolRejection('Invalid Transaction: Transaction is outdated')).toBe('Stale');
    expect(classifyPoolRejection('Transaction will be valid in the future')).toBe('Future');
    expect(classifyPoolRejection('ExhaustsResources')).toBe('ExhaustsResources');
    expect(classifyPoolRejection('something else')).toBe('Other');
    expect(isWalletRejection('Cancelled')).toBe(true);
    expect(isWalletRejection('User rejected the request')).toBe(true);
    expect(isWalletRejection('Rejected by user')).toBe(true);
    expect(isWalletRejection('network error')).toBe(false);
  });
  test('failure codes from the lifecycle map back to copy', () => {
    expect(mapFailureCode('wallet.Rejected')).toBe(WALLET_REJECTED);
    expect(mapFailureCode('pool.Dropped')).toBe(DROPPED);
    expect(mapFailureCode('era.Expired')).toBe(DROPPED);
    expect(mapFailureCode('pool.Usurped')).toBe(REPLACED);
    expect(mapFailureCode('pool.Invalid').main).toBe('err.notAccepted.main');
    expect(mapFailureCode('pool.Payment').main).toBe('err.needFee.main');
    expect(mapFailureCode('token.FundsUnavailable').main).toBe('err.notEnough.main');
    expect(mapFailureCode('arithmetic.Underflow').main).toBe('err.arith.main');
    expect(mapFailureCode('system.BadOrigin').main).toBe('err.unexpected.main');
    expect(mapFailureCode('weird').main).toBe('err.unexpected.main');
    expect(mapFailureCode('assetConversion.Overflow').main).toBe('err.overflow.main');
  });
  test('a wallet that changed its own signed transaction is named, and it was not sent (DECISIONS 260)', () => {
    expect(mapFailureCode('sign.WalletChanged')).toEqual({ main: 'err.walletChanged.main', second: 'err.walletChanged.second', spent: 'nothing', code: 'sign.WalletChanged' });
    expect(allErrorCopyKeys()).toEqual(expect.arrayContaining(['err.walletChanged.main', 'err.walletChanged.second']));
  });
});

describe('nullish inputs and odd codes', () => {
  test('never throw', () => {
    expect(classifyPoolRejection(undefined as unknown as string)).toBe('Other');
    expect(isWalletRejection(undefined as unknown as string)).toBe(false);
    expect(mapFailureCode('.x').main).toBe('err.unexpected.main');
  });
});

describe('transport failures are not rejections', () => {
  test('the library timeout and socket losses are transport failures', () => {
    for (const m of ['No response received from RPC endpoint in 60s', 'No response received from RPC endpoint in 10s',
      'disconnected from wss://testnet.polkadex.ee: 1006:: Abnormal Closure', 'WebSocket is not connected', 'Metadata_metadata_at_version did not answer within 10000 ms']) {
      expect(isTransportFailure(m)).toBe(true);
    }
  });
  test('node refusals are not transport failures', () => {
    for (const m of ['1010: Invalid Transaction: Inability to pay some fees', 'Transaction has a bad signature', '1014: Priority is too low', 'Rejected by user']) {
      expect(isTransportFailure(m)).toBe(false);
    }
    expect(isTransportFailure(undefined as unknown as string)).toBe(false);
  });
  test('the unknown outcome never says nothing was spent, and its copy exists', () => {
    expect(SEND_UNKNOWN.spent).toBe('unknown');
    expect(hasCopy(SEND_UNKNOWN.main)).toBe(true);
    expect(hasCopy(SEND_UNKNOWN.second!)).toBe(true);
    const copy = COPY as Readonly<Record<string, string>>;
    expect(copy[SEND_UNKNOWN.main]).toMatch(/may still go through/);
    expect(copy[SEND_UNKNOWN.second!]).toMatch(/Activity/);
    expect(allErrorCopyKeys()).toContain('tx.sendUnknown');
  });
});

// Issue #191 (DECISIONS 282): the three HyperFungibleToken errors runtime 394 adds have their own entries. A changed
// precision can be retried, a missing fee or collector is a move that is not set up, and call data the app never sends
// is unexpected.
describe('the three HyperFungibleToken errors of runtime 394 (issue #191)', () => {
  test.each([
    ['AmountNotRepresentable', 'err.moveFailed.main', 'err.moveFailed.second', 'retry'],
    ['BridgeFeeNotSet', 'err.moveNotSetUp.main', 'err.moveNotSetUp.second', 'wait'],
    ['CallDataTooLong', 'err.unexpected.main', 'err.unexpected.second', 'support'],
  ])('hyperFungibleToken.%s has its own entry: %s', (name, main, second, action) => {
    expect(hasExplicitEntry('hyperFungibleToken', name)).toBe(true);
    expect(mapDispatchError({ kind: 'Module', section: 'hyperFungibleToken', name }))
      .toEqual({ main, second, action, spent: 'feeOnly', code: `hyperFungibleToken.${name}` });
  });
});

test('silent wallet gives a safe next step', () => {
  const error = mapFailureCode('sign.WalletTimeout');
  expect(error.spent).toBe('nothing');
  expect(tKey(error.main)).toMatch(/wallet did not reply.*Nothing was sent/);
  expect(tKey(error.second!)).toMatch(/Decline/);
});
