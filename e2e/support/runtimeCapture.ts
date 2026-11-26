import { Metadata, TypeRegistry } from '@polkadot/types';
import type { RuntimeVersion } from '@polkadot/types/interfaces/state';
import type { ChainFixture } from './fakeChain.ts';

export interface RuntimeCapture extends ChainFixture {
  network: string;
  specName: string;
  transactionVersion: number;
  blockHash: string;
  blockNumber: number;
  metadataVersions: number[];
}

const quoteMethods = ['get_reserves', 'quote_price_exact_tokens_for_tokens', 'quote_price_tokens_for_exact_tokens'];

/** Check the capture against the recorded finalized block before the in-memory node serves it. */
export function validateRuntimeCapture(candidate: RuntimeCapture, reference: RuntimeCapture): void {
  for (const field of ['network', 'genesisHash', 'specName', 'specVersion', 'transactionVersion', 'blockNumber', 'blockHash', 'metadata'] as const) {
    if (candidate[field] !== reference[field]) throw new Error(`capture ${field} differs from the recorded checkpoint`);
  }
  if (candidate.metadataAtVersion?.['14'] !== undefined && candidate.metadataAtVersion['14'] !== reference.metadata) {
    throw new Error('capture v14 differs from the recorded checkpoint metadata');
  }
  if (!Array.isArray(candidate.metadataVersions) || !candidate.metadataVersions.some((v) => v === 15 || v === 16)) {
    throw new Error('runtime qualification requires v15 or v16 runtime API metadata');
  }
  for (const version of [15, 16]) {
    const hex = candidate.metadataAtVersion?.[version];
    if (!candidate.metadataVersions.includes(version) && hex === undefined) continue;
    if (!candidate.metadataVersions.includes(version) || typeof hex !== 'string') {
      throw new Error(`advertised versions and returned metadata disagree for v${version}`);
    }
    const registry = new TypeRegistry();
    const md = new Metadata(registry, hex as `0x${string}`);
    if (md.version !== version || md.toHex() !== hex) throw new Error(`invalid capture encoding for v${version}`);
    registry.setMetadata(md);
    const system = md.asLatest.pallets.find((pallet) => pallet.name.toString() === 'System');
    const constant = system?.constants.find((entry) => entry.name.toString() === 'Version');
    if (!constant) throw new Error(`metadata v${version} lacks System.Version`);
    const runtime = registry.createTypeUnsafe<RuntimeVersion>(registry.createLookupType(constant.type), [constant.value.toU8a(true)]);
    if (runtime.specVersion.toNumber() !== reference.specVersion || runtime.transactionVersion.toNumber() !== reference.transactionVersion) {
      throw new Error(`metadata v${version} identifies spec/tx ${runtime.specVersion}/${runtime.transactionVersion}, expected ${reference.specVersion}/${reference.transactionVersion}`);
    }
    const api = md.asLatest.apis.find((entry) => entry.name.toString() === 'AssetConversionApi');
    for (const name of quoteMethods) {
      if (!api?.methods.some((method) => method.name.toString() === name)) throw new Error(`metadata v${version} lacks AssetConversionApi.${name}`);
    }
  }
}
