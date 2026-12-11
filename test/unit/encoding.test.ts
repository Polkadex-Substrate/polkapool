// SCALE bytes against the testnet note's examples (LLD 5.2), against
// @polkadot/types encoding the same values, and against calls built from the
// committed spec 393 metadata snapshot.

import { describe, expect, test, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { TypeRegistry, Metadata, expandMetadata } from '@polkadot/types';
import { blake2AsU8a, cryptoWaitReady, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import {
  assetKindHex, decodeAssetKind, directPath, encodeAssetKind, encodePath, isValidAssetId, sameAssetKind, withId,
} from '../../src/core/encoding/assetKind.ts';
import {
  bytesToHex, concatBytes, decodeOptionU128, decodeOptionU128Pair, decodeU128, encodeCompact, encodeU128, hexToBytes, isHex,
} from '../../src/core/encoding/scale.ts';
import { encodeBool } from '../../src/core/encoding/scale.ts';
import {
  RUNTIME_API, decodeQuoteResult, decodeReservesResult, encodeGetReservesArgs, encodeQuoteArgs, encodeSwapExactInArgs, encodeSwapExactOutArgs,
} from '../../src/core/encoding/runtimeApi.ts';
import { base58Decode, base58Encode, checkSs58, encodeSs58, POLKADEX_SS58_PREFIX } from '../../src/core/encoding/ss58.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { buildSwapTx, planSwap } from '../../src/chain/swapTx.ts';
import { buildLiquidityTx, buildPlanTx } from '../../src/chain/liquidityTx.ts';
import { planAdd, planRemove } from '../../src/core/pool/plan.ts';

const TUSDT = withId('777001');
// Test account from the testnet note (LLD 5.2), public key checked below.
const TEST_ACCOUNT = 'esnNMVWvaZ7KMRdxEPjwJRmfo1QLQ8rx6gZTjLNaTM5dbifPw';
const TEST_PUBKEY = '0x46e6143affb36bef8a190dc5e9015b7fb89fb4706e7aed0add4e7cafd7d5e52c';
const blake512 = (d: Uint8Array): Uint8Array => blake2AsU8a(d, 512);

describe('asset kinds and paths (NativeOrWithId<u128>)', () => {
  test('Native = 0x00; WithId(777001) = 0x01 ++ u128 LE', () => {
    expect(assetKindHex('Native')).toBe('0x00');
    expect(assetKindHex(TUSDT)).toBe('0x0129db0b00000000000000000000000000');
  });
  test('path [Native, WithId(777001)] = 0x08 00 01 29db0b...', () => {
    expect(bytesToHex(encodePath(['Native', TUSDT]))).toBe('0x08000129db0b00000000000000000000000000');
  });
  test('decode round trip and id rules', () => {
    const b = concatBytes(encodeAssetKind(TUSDT), encodeAssetKind('Native'));
    expect(decodeAssetKind(b, 0)).toEqual({ kind: TUSDT, read: 17 });
    expect(decodeAssetKind(b, 17)).toEqual({ kind: 'Native', read: 1 });
    expect(() => decodeAssetKind(Uint8Array.of(2))).toThrow(TypeError);
    expect(isValidAssetId('0')).toBe(true);
    expect(isValidAssetId('007')).toBe(false);
    expect(isValidAssetId('-1')).toBe(false);
    expect(isValidAssetId((2n ** 128n).toString())).toBe(false);
    expect(() => withId('1.5')).toThrow(RangeError);
    expect(() => encodeAssetKind({ WithId: 'x' })).toThrow(RangeError);
    expect(sameAssetKind({ WithId: '6' }, { WithId: '6' })).toBe(true);
    expect(sameAssetKind('Native', { WithId: '6' })).toBe(false);
    expect(() => directPath('Native', 'Native')).toThrow(RangeError);
    expect(directPath('Native', TUSDT)).toEqual(['Native', TUSDT]);
  });
  test('matches @polkadot/types for the same type definitions', () => {
    const r = new TypeRegistry();
    r.register({ NativeOrWithId: { _enum: { Native: 'Null', WithId: 'u128' } } });
    expect(r.createType('Vec<NativeOrWithId>', ['Native', { WithId: 777001 }]).toHex()).toBe(bytesToHex(encodePath(['Native', TUSDT])));
    for (const n of [0n, 1n, 63n, 64n, 16383n, 16384n, 2n ** 30n - 1n, 2n ** 30n, 2n ** 64n]) {
      expect(bytesToHex(encodeCompact(n))).toBe(bytesToHex(r.createType('Compact<u128>', n).toU8a()));
    }
  });
});

describe('SCALE primitives', () => {
  test('u128 LE and hex helpers', () => {
    expect(bytesToHex(encodeU128(10_000_000_000_000n))).toBe('0x00a0724e180900000000000000000000');
    expect(decodeU128(hexToBytes('0x00a0724e180900000000000000000000'))).toBe(10_000_000_000_000n);
    expect(() => encodeU128(-1n)).toThrow(RangeError);
    expect(() => encodeU128(2n ** 128n)).toThrow(RangeError);
    expect(() => decodeU128(new Uint8Array(15))).toThrow(RangeError);
    expect(isHex('0x')).toBe(true);
    expect(isHex('0x0')).toBe(false);
    expect(() => hexToBytes('zz')).toThrow(TypeError);
    expect(() => encodeCompact(-1)).toThrow(RangeError);
  });
  test('Option decoders reject trailing or short bytes', () => {
    expect(decodeOptionU128('0x00')).toBeNull();
    expect(() => decodeOptionU128('0x0100')).toThrow(TypeError);
    expect(decodeOptionU128Pair('0x00')).toBeNull();
    expect(() => decodeOptionU128Pair('0x01' + '00'.repeat(31))).toThrow(TypeError);
  });
});

describe('runtime API state_call bytes (testnet note)', () => {
  test('quote 10 PDEX -> tUSDT: args hex exactly as in the note', () => {
    expect(RUNTIME_API.quoteExactIn).toBe('AssetConversionApi_quote_price_exact_tokens_for_tokens');
    expect(encodeQuoteArgs('Native', TUSDT, 10_000_000_000_000n, true))
      .toBe('0x00' + '0129db0b00000000000000000000000000' + '00a0724e180900000000000000000000' + '01');
  });
  test('quote result 0x01d8421b... = Some(1,786,584)', () => {
    expect(decodeQuoteResult('0x01d8421b00000000000000000000000000')).toBe(1_786_584n);
  });
  test('get_reserves args and the post-seeding reserves answer', () => {
    expect(encodeGetReservesArgs('Native', TUSDT)).toBe('0x000129db0b00000000000000000000000000');
    expect(decodeReservesResult('0x018e336495a5e907000000000000000000bbefc917000000000000000000000000'))
      .toEqual([2_227_222_222_222_222n, 399_110_075n]);
  });
});

// The same bytes from the 393 capture the suites run on, from the mainnet 394 capture (test gap 5)
// and from the testnet 394 capture at block 149531 (issue #101).
const MAINNET_GENESIS = '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c';
for (const [file, spec, genesis] of [['metadata-393.json', 393, TESTNET.genesisHash], ['metadata-394.json', 394, TESTNET.genesisHash], ['metadata-mainnet-394.json', 394, MAINNET_GENESIS]] as const) describe(`swap call bytes (LLD 5.2), ${file}`, () => {
  let registry: TypeRegistry;
  let decorated: ReturnType<typeof expandMetadata>;
  let callIndex: (name: string) => string;

  beforeAll(() => {
    const fx = JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8')) as { specVersion: number; genesisHash: string; metadata: string };
    expect(fx.specVersion).toBe(spec);
    expect(fx.genesisHash).toBe(genesis);
    registry = new TypeRegistry();
    const md = new Metadata(registry, fx.metadata as `0x${string}`);
    registry.setMetadata(md);
    registry.setChainProperties(registry.createType('ChainProperties', { ss58Format: 88 }) as never);
    decorated = expandMetadata(registry, md);
    callIndex = (name: string) => {
      const p = md.asLatest.pallets.find((x) => x.name.toString() === 'AssetConversion');
      if (!p || p.calls.isNone) throw new Error('no AssetConversion calls');
      const v = registry.lookup.getSiType(p.calls.unwrap().type).def.asVariant.variants.find((x) => x.name.toString() === name);
      if (!v) throw new Error(`no ${name}`);
      return bytesToHex(Uint8Array.of(p.index.toNumber(), v.index.toNumber()));
    };
  });

  const EXACT_IN_HEX = '0x2e03' + '08000129db0b00000000000000000000000000' + '00a0724e180900000000000000000000'
    + 'f41f1b00000000000000000000000000' + TEST_PUBKEY.slice(2) + '01';
  const EXACT_OUT_HEX = '0x2e04' + '080129db0b0000000000000000000000000000' + '005039278c0400000000000000000000'
    + '16c00d00000000000000000000000000' + TEST_PUBKEY.slice(2) + '01';

  test('call indices from metadata are pallet 46, calls 3 and 4', () => {
    expect(callIndex('swap_exact_tokens_for_tokens')).toBe('0x2e03');
    expect(callIndex('swap_tokens_for_exact_tokens')).toBe('0x2e04');
  });

  test('exact in, 10 PDEX, min 1,777,652, keep alive: buildSwapTx output equals the LLD hex', () => {
    const plan = planSwap({ kind: 'exactIn', from: 'Native', to: TUSDT, amountIn: 10_000_000_000_000n, amountOut: 1_786_584n, consistency: 'match' },
      { protectionBps: 50, sendTo: TEST_ACCOUNT }, TESTNET.limits);
    expect(plan.amountOutMin).toBe(1_777_652n);
    const call = buildSwapTx({ tx: decorated.tx }, plan);
    expect(call.toHex()).toBe(EXACT_IN_HEX);
  });

  test('exact out, 5 PDEX, max 901,142: buildSwapTx output equals the LLD hex', () => {
    const plan = planSwap({ kind: 'exactOut', from: TUSDT, to: 'Native', amountIn: 896_659n, amountOut: 5_000_000_000_000n, consistency: 'match' },
      { protectionBps: 50, sendTo: TEST_ACCOUNT }, TESTNET.limits);
    expect(plan.amountInMax).toBe(901_142n);
    expect(buildSwapTx({ tx: decorated.tx }, plan).toHex()).toBe(EXACT_OUT_HEX);
  });

  // Pool calls (M3): argument order as the runtime declares it, amounts as u128 LE (not compact).
  const le = (v: bigint): string => { let h = ''; for (let i = 0n; i < 16n; i++) h += ((v >> (8n * i)) & 0xffn).toString(16).padStart(2, '0'); return h; };
  const PAIR_HEX = '00' + '0129db0b00000000000000000000000000'; // Native, WithId(777001)

  test('pool call indices from metadata are pallet 46, calls 1 (add) and 2 (remove)', () => {
    expect(callIndex('add_liquidity')).toBe('0x2e01');
    expect(callIndex('remove_liquidity')).toBe('0x2e02');
  });

  test('add_liquidity, E7 (10 tUSDT at 0.5%): asset1, asset2, amount1_desired, amount2_desired, amount1_min, amount2_min, mint_to', () => {
    const r = planAdd({ reservePdex: 2_227_222_222_222_222n, reserveUsdt: 399_110_075n, lpSupply: 942_809_041_582n }, 'USDT', 10_000_000n, 50, TEST_ACCOUNT, ['Native', TUSDT]);
    if (!r.ok) throw new Error('plan');
    const hex = '0x2e01' + PAIR_HEX + le(55_804_710_573_197n) + le(10_000_000n) + le(55_525_687_020_332n) + le(9_950_000n) + TEST_PUBKEY.slice(2);
    expect(buildLiquidityTx({ tx: decorated.tx }, r.plan).toHex()).toBe(hex);
    expect(buildPlanTx({ tx: decorated.tx }, r.plan).toHex()).toBe(hex);
  });

  test('remove_liquidity, E8 (1% of the supply at 0.5%): asset1, asset2, lp_token_burn, amount1_min_receive, amount2_min_receive, withdraw_to', () => {
    const plan = planRemove({ reservePdex: 2_227_222_222_222_222n, reserveUsdt: 399_110_075n, lpSupply: 942_809_041_582n }, 9_428_090_415n, 50, TEST_ACCOUNT, ['Native', TUSDT]);
    const hex = '0x2e02' + PAIR_HEX + le(9_428_090_415n) + le(22_160_861_109_184n) + le(3_971_145n) + TEST_PUBKEY.slice(2);
    expect(buildLiquidityTx({ tx: decorated.tx }, plan).toHex()).toBe(hex);
    expect(buildPlanTx({ tx: decorated.tx }, plan).toHex()).toBe(hex);
  });

  test('the hand encoder in core produces the same argument bytes', () => {
    const key = hexToBytes(TEST_PUBKEY);
    expect(callIndex('swap_exact_tokens_for_tokens') + encodeSwapExactInArgs(['Native', TUSDT], 10_000_000_000_000n, 1_777_652n, key, true).slice(2)).toBe(EXACT_IN_HEX);
    expect(callIndex('swap_tokens_for_exact_tokens') + encodeSwapExactOutArgs([TUSDT, 'Native'], 5_000_000_000_000n, 901_142n, key, true).slice(2)).toBe(EXACT_OUT_HEX);
    expect(() => encodeSwapExactInArgs(['Native', TUSDT], 1n, 1n, new Uint8Array(31), true)).toThrow(RangeError);
    expect(() => encodeSwapExactOutArgs(['Native', TUSDT], 1n, 1n, new Uint8Array(33), true)).toThrow(RangeError);
  });
});

describe('SS58 rules (FR-W4)', () => {
  beforeAll(async () => { await cryptoWaitReady(); });

  test('the note’s test account decodes to the stated public key with prefix 88', () => {
    const r = checkSs58(TEST_ACCOUNT, blake512);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(bytesToHex(r.publicKey)).toBe(TEST_PUBKEY);
      expect(r.prefix).toBe(POLKADEX_SS58_PREFIX);
    }
    expect(bytesToHex(decodeAddress(TEST_ACCOUNT))).toBe(TEST_PUBKEY);
  });
  test('the configured testnet pool account is a valid prefix-88 address', () => {
    expect(checkSs58(TESTNET.pool.account as string, blake512).ok).toBe(true);
  });
  test('encode matches @polkadot/util-crypto for prefixes 88 and two-byte prefixes', () => {
    const key = hexToBytes(TEST_PUBKEY);
    expect(encodeSs58(key, blake512)).toBe(encodeAddress(key, 88));
    expect(encodeSs58(key, blake512, 0)).toBe(encodeAddress(key, 0));
    expect(encodeSs58(key, blake512, 1284)).toBe(encodeAddress(key, 1284));
    expect(checkSs58(encodeAddress(key, 1284), blake512, 1284).ok).toBe(true);
    expect(() => encodeSs58(new Uint8Array(31), blake512)).toThrow(RangeError);
  });
  test('rejects 0x hex, other prefixes, bad checksum, bad alphabet, wrong length, empty', () => {
    expect(checkSs58('', blake512)).toEqual({ ok: false, reason: 'empty' });
    expect(checkSs58(TEST_PUBKEY, blake512)).toEqual({ ok: false, reason: 'hex' });
    expect(checkSs58(encodeAddress(hexToBytes(TEST_PUBKEY), 42), blake512)).toEqual({ ok: false, reason: 'prefix' });
    const last = TEST_ACCOUNT.slice(-1) === 'w' ? 'x' : 'w';
    expect(checkSs58(TEST_ACCOUNT.slice(0, -1) + last, blake512)).toEqual({ ok: false, reason: 'checksum' });
    expect(checkSs58('es0OIl', blake512)).toEqual({ ok: false, reason: 'alphabet' });
    expect(checkSs58('esnNMVWv', blake512)).toEqual({ ok: false, reason: 'length' });
    expect(checkSs58(base58Encode(Uint8Array.of(200, 1, 2)), blake512)).toEqual({ ok: false, reason: 'prefix' });
  });
  test('base58 round trip keeps leading zero bytes', () => {
    const b = Uint8Array.of(0, 0, 1, 2, 255);
    expect(base58Decode(base58Encode(b))).toEqual(b);
    expect(base58Decode('0')).toBeNull();
  });
});

describe('edge branches', () => {
  test('bool, oversized compact, one-byte two-byte-prefix, nullish input', () => {
    expect(bytesToHex(encodeBool(false))).toBe('0x00');
    expect(bytesToHex(encodeBool(true))).toBe('0x01');
    expect(() => encodeCompact(2n ** 600n)).toThrow(RangeError);
    const blake = (d: Uint8Array): Uint8Array => blake2AsU8a(d, 512);
    expect(checkSs58(base58Encode(Uint8Array.of(70)), blake)).toEqual({ ok: false, reason: 'prefix' });
    expect(checkSs58(undefined as unknown as string, blake)).toEqual({ ok: false, reason: 'empty' });
  });
});
