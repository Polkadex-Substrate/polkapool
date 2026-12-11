// Mainnet reports spec 394 too, and runs other code (test gap 5). Its metadata, captured with
// scripts/spikes/mainnet-smoke.mjs --write, must offer what the suites prove on the testnet
// captures: the pallets the app calls and reads, field by field with their types, and the
// transaction extensions. Compared with the 393 capture the fake chain and the signing suites run
// on, and with the 394 capture of the testnet. Only System's Version constant may differ: it
// carries the spec number. A runtime upgrade that changes any of it fails here until re-captured.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { GenericExtrinsic, Metadata, TypeRegistry } from '@polkadot/types';
import { allExtensions } from '@polkadot/types/extrinsic/signedExtensions';
import { installPolkadotFixes, unsignableExtensions } from '../../src/chain/txExtensions.ts';
import { LIBRARY_EXTENSIONS } from '../../src/chain/submit.ts';

interface Capture { network: string; specVersion: number; genesisHash: string; metadata: string; metadataAtVersion: Record<string, string> }
const capture = (file: string): Capture => JSON.parse(readFileSync(new URL(`../fixtures/${file}`, import.meta.url), 'utf8')) as Capture;
const MAINNET = capture('metadata-mainnet-394.json');
const SUITES = [capture('metadata-393.json'), capture('metadata-394.json')];
const PALLETS = ['AssetConversion', 'AssetConversionTxPayment', 'Assets', 'PoolAssets', 'Balances', 'TransactionPayment', 'System'];

const registries = new Map<string, { registry: TypeRegistry; metadata: Metadata }>();
function registryOf(hex: string): { registry: TypeRegistry; metadata: Metadata } {
  const known = registries.get(hex);
  if (known) return known;
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  const registry = new TypeRegistry();
  const metadata = new Metadata(registry, hex as `0x${string}`);
  registry.setMetadata(metadata);
  registries.set(hex, { registry, metadata });
  return { registry, metadata };
}

/** A pallet's calls, events, errors, constants and storage names, with every type written out. */
function surface(hex: string, name: string) {
  const { registry, metadata } = registryOf(hex);
  const p = metadata.asLatest.pallets.find((x) => x.name.toString() === name);
  if (!p) return null;
  const type = (id: Parameters<typeof registry.lookup.getTypeDef>[0]) => registry.lookup.getTypeDef(id).type;
  const variants = (o: { isNone: boolean; unwrap(): { type: Parameters<typeof registry.lookup.getSiType>[0] } }) => (o.isNone ? [] : registry.lookup.getSiType(o.unwrap().type).def.asVariant.variants
    .map((v) => [v.name.toString(), v.fields.map((f) => [f.name.toString(), type(f.type)])]));
  return {
    index: p.index.toNumber(), calls: variants(p.calls), events: variants(p.events), errors: variants(p.errors).map(([n]) => n),
    constants: p.constants.filter((c) => !(name === 'System' && c.name.toString() === 'Version')).map((c) => [c.name.toString(), type(c.type), c.value.toHex()]),
    storage: p.storage.isNone ? [] : p.storage.unwrap().items.map((s) => s.name.toString()),
  };
}

const extensions = (hex: string) => {
  const { registry, metadata } = registryOf(hex);
  return metadata.asLatest.extrinsic.transactionExtensions.map((e) => [e.identifier.toString(), registry.lookup.getTypeDef(e.type).type]);
};

describe('the mainnet runtime 394 against the captures the suites run on', () => {
  test('the capture is the mainnet: its genesis, spec 394 and the v14, v15 and v16 metadata', () => {
    expect(MAINNET).toMatchObject({ network: 'mainnet', specVersion: 394, genesisHash: '0x3920bcb4960a1eef5580cd5367ff3f430eef052774f78468852f7b9cb39f8a3c' });
    expect(Object.keys(MAINNET.metadataAtVersion)).toEqual(['15', '16']);
  });
  test('mainnet metadata: assetConversion calls, events and constants and the transaction extensions equal the fixture the suites run on', () => {
    for (const other of SUITES) {
      for (const p of PALLETS) {
        const mine = surface(MAINNET.metadata, p);
        expect(mine, p).not.toBeNull();
        expect(mine, `${p} against the ${other.network} ${other.specVersion} capture`).toEqual(surface(other.metadata, p));
      }
      expect(extensions(MAINNET.metadata)).toEqual(extensions(other.metadata));
    }
    for (const other of SUITES) {
      expect(extensions(MAINNET.metadataAtVersion['16']!), `v16 against the ${other.network} ${other.specVersion} capture`).toEqual(extensions(other.metadataAtVersion['16']!));
    }
  });
  test('every mainnet extension is one the app can sign for', () => {
    for (const hex of [MAINNET.metadata, MAINNET.metadataAtVersion['15']!, MAINNET.metadataAtVersion['16']!]) {
      expect(unsignableExtensions(registryOf(hex).registry, LIBRARY_EXTENSIONS, allExtensions)).toEqual([]);
    }
  });
});
