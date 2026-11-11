import type { ChainFixture } from './fakeChain.ts';
import { Metadata, TypeRegistry } from '@polkadot/types';

/** Fixture for recovery persistence tests; never used to validate or submit a bridge transfer. */
export function recoveryFixture(base: ChainFixture): ChainFixture {
  const registry = new TypeRegistry();
  const json = new Metadata(registry, base.metadataAtVersion['16'] as `0x${string}`).toJSON() as any;
  const storage = json.metadata.v16.pallets.find((p: any) => p.name === 'IsmpParams').storage;
  // Spec 393 lacks these declarations, so the normal fixture intentionally keeps Across
  // networks closed. Recovery tests only need the declarations; no fee values or bridge
  // execution are provided. These are synthetic Option entries, not release 394 metadata.
  const template = storage.items.find((s: any) => s.name === 'Coprocessor');
  for (const name of ['BridgeFees', 'FeeCollector']) storage.items.push({ ...template, name, docs: [] });
  const metadata = new Metadata(registry, json).toHex();
  return { ...base, metadata, metadataAtVersion: { ...base.metadataAtVersion, '16': metadata } };
}
