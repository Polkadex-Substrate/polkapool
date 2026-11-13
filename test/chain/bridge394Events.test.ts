// MON-12: where the app reads a 394 send's result, proven against the recorded
// runtime 394 metadata (test/fixtures/metadata-394.json) and the live storage
// values of the CEO's run (test/fixtures/storage-394.json), not a hand-written
// event. The app takes the delivery reference from TokenSent field 4 and the
// amount the move took from field 2; the bridge fee is a separate
// BridgeFeePaid event and storage value, in the moved asset.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Metadata, TypeRegistry } from '@polkadot/types';
import { hexToU8a, u8aConcat } from '@polkadot/util';
import { sellFacts, tokenSent } from '../../src/bridge/polkadex.ts';
import type { EventRecordLike } from '../../src/chain/events.ts';
import { TESTNET } from '../../src/config/networks.ts';

const fx = JSON.parse(readFileSync(new URL('../fixtures/metadata-394.json', import.meta.url), 'utf8')) as { metadata: `0x${string}`; specVersion: number };
const live = JSON.parse(readFileSync(new URL('../fixtures/storage-394.json', import.meta.url), 'utf8')) as { entries: { item: string; args: unknown[]; value: string }[] };
const registry = new TypeRegistry(); const metadata = new Metadata(registry, fx.metadata); registry.setMetadata(metadata);
const pallet = (name: string) => metadata.asLatest.pallets.find((p) => p.name.toString() === name)!;
const variants = (name: string) => registry.lookup.getSiType(pallet(name).events.unwrap().type).def.asVariant.variants;
const variant = (palletName: string, event: string) => variants(palletName).find((v) => v.name.toString() === event)!;

/** Encodes a runtime event by its metadata: pallet index, variant index, then each field by its declared type. */
function encoded(palletName: string, event: string, values: readonly unknown[]): EventRecordLike {
  const v = variant(palletName, event);
  const fields = v.fields.map((f, i) => registry.createTypeUnsafe(registry.createLookupType(f.type), [values[i]]).toU8a());
  const decoded = registry.createType('Event', u8aConcat(new Uint8Array([pallet(palletName).index.toNumber(), v.index.toNumber()]), ...fields));
  return { event: decoded } as unknown as EventRecordLike;
}

const FROM = `0x${'07'.repeat(32)}`, COLLECTOR = `0x${'0f'.repeat(32)}`, RECIPIENT = '0x1234567890abcdef1234567890abcdef12345678';
const COMMITMENT = `0x${'c0'.repeat(32)}`;
const sent = (amount: bigint) => encoded('HyperFungibleToken', 'TokenSent', [FROM, RECIPIENT, amount, { Evm: 11155111 }, COMMITMENT]);
const feePaid = (fee: bigint) => encoded('HyperFungibleToken', 'BridgeFeePaid', [FROM, COLLECTOR, '777001', { Evm: 11155111 }, fee]);

describe('TokenSent on 394', () => {
  test('the metadata declares from, to, amount, dest, commitment in that order; the app reads 2 and 4', () => {
    expect(fx.specVersion).toBe(394);
    const v = variant('HyperFungibleToken', 'TokenSent');
    expect(v.fields.map((f) => f.name.toString())).toEqual(['from', 'to', 'amount', 'dest', 'commitment']);
    expect(v.fields[4]!.typeName.toString()).toBe('H256');
    expect(v.fields[2]!.typeName.toString()).toMatch(/Balance$/);
    // The recipient is bounded at 32 bytes on chain, not 20: the app's own 20-byte check is what holds (186).
    expect(v.fields[1]!.typeName.toString()).toMatch(/BoundedVec<u8, .*ConstU32<32>>/);
  });
  test('a TokenSent decoded through the 394 metadata gives the app its delivery reference and the amount sent', () => {
    const record = sent(2_500_000n);
    expect(String(record.event.section)).toBe('hyperFungibleToken'); expect(String(record.event.method)).toBe('TokenSent');
    expect(tokenSent([record])).toBe(COMMITMENT);
    expect(sellFacts([record], 'anyone', TESTNET)).toEqual({ sentAmount: 2_500_000n });
  });
  test('the fee is its own BridgeFeePaid event; it changes neither the reference nor the amount read from TokenSent', () => {
    const fee = variant('HyperFungibleToken', 'BridgeFeePaid');
    expect(fee.fields.map((f) => f.name.toString())).toEqual(['from', 'collector', 'asset_id', 'dest', 'fee']);
    const events = [feePaid(1_000_000n), sent(2_500_000n)];
    expect(tokenSent(events)).toBe(COMMITMENT);
    expect(sellFacts(events, 'anyone', TESTNET).sentAmount).toBe(2_500_000n);
  });
  test('two TokenSent events, or none, give no reference (never a guess)', () => {
    expect(tokenSent([sent(1n), sent(2n)])).toBeNull(); expect(tokenSent([feePaid(1n)])).toBeNull();
  });
});

describe('bridge fees on 394, from the live storage values', () => {
  const storage = (name: string) => pallet('IsmpParams').storage.unwrap().items.find((i) => i.name.toString() === name)!;
  const value = (assetId: string) => live.entries.find((e) => e.item === 'IsmpParams.BridgeFees' && e.args[0] === assetId)!.value;
  test('BridgeFees is a per asset and destination fee in that asset; unset fails the send', () => {
    expect(storage('BridgeFees').docs.map(String).join(' ')).toMatch(/in that asset; unset fails the send/);
  });
  test('the live values decode as 1 tUSDT (777001, 6 decimals) and 6 PDEX (0, 12 decimals)', () => {
    const type = registry.createLookupType(storage('BridgeFees').type.asMap.value);
    const fee = (assetId: string) => BigInt(registry.createTypeUnsafe(type, [hexToU8a(value(assetId))]).toString());
    expect(fee(TESTNET.assets.USDT!.assetsPalletId!)).toBe(10n ** BigInt(TESTNET.assets.USDT!.decimals));
    expect(fee(TESTNET.bridge!.nativeAssetId)).toBe(6n * 10n ** BigInt(TESTNET.assets.PDEX.decimals));
  });
});
