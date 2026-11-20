// CheckMetadataHash mode 1 (roadmap S9-2, DECISIONS 258). Polkapool signs with
// mode 0 (no hash) by default; a wallet that signs only with the hash enabled
// (reported for Nova over WalletConnect) is named in the network's
// `features.metadataHashWallets`, and only then is the RFC-0078 metadata hash
// of the connected runtime computed and signed over.
//
// The hash is computed from the metadata the api loaded, as the runtime
// served it, so it must be v15 or later: RFC-0078 hashes the v15 type order,
// which differs from v14's, so a v14-only api is refused rather than hashed
// wrongly. Token decimals and symbol come from the node's chain properties;
// spec name, spec version and the address format are checked against the
// metadata by the library. Anything that cannot give the hash throws, and
// submit() then refuses before the wallet is asked.
//
// The library (@polkadot-api/merkleize-metadata, pinned) is loaded only here,
// by dynamic import, so it is never in the first load.

import { METADATA_HASH } from '../core/errors/polkadexErrors.ts';

export const METADATA_HASH_CODE = METADATA_HASH.code;

/** What this module reads from an ApiPromise. */
export interface MetadataApi {
  runtimeMetadata: { version: number; toU8a(): Uint8Array };
  runtimeVersion: { specName: { toString(): string }; specVersion: { toString(): string } };
  registry: { getChainProperties(): { ss58Format: OptionLike<unknown>; tokenDecimals: OptionLike<ArrayLike<unknown>>; tokenSymbol: OptionLike<ArrayLike<unknown>> } | undefined };
}
interface OptionLike<T> { isSome: boolean; unwrap(): T }

export interface MerkleizeOptions { decimals: number; tokenSymbol: string; specVersion: number; specName: string; base58Prefix?: number }
export type Merkleize = (bytes: Uint8Array, o: MerkleizeOptions) => { digest(): Uint8Array };

export const loadMerkleizer = async (): Promise<Merkleize> => (await import('@polkadot-api/merkleize-metadata')).merkleizeMetadata as Merkleize;

/** Does this account's wallet sign only with the metadata hash? An empty list never says yes. */
export function wantsMetadataHash(wallets: readonly string[], account: { source?: string }): boolean {
  return typeof account.source === 'string' && wallets.includes(account.source);
}

const toHex = (b: Uint8Array): string => `0x${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;

/** One hash per loaded metadata object (a runtime upgrade loads a new one). */
const cache = new WeakMap<object, string>();

/** The RFC-0078 metadata hash of the runtime the api is connected to; throws when it cannot be computed. */
export async function metadataHashOf(api: MetadataApi, load: () => Promise<Merkleize> = loadMerkleizer): Promise<string> {
  const md = api.runtimeMetadata;
  const version = md.version;
  if (!(version >= 15)) throw new Error(`metadata hash: the node served metadata v${version}; v15 or later is needed (v14 cannot give the hash)`);
  const known = cache.get(md);
  if (known) return known;
  const props = api.registry.getChainProperties();
  const decimals = props?.tokenDecimals.isSome ? Number(String(props.tokenDecimals.unwrap()[0])) : NaN;
  const tokenSymbol = props?.tokenSymbol.isSome ? String(props.tokenSymbol.unwrap()[0]) : '';
  if (!Number.isInteger(decimals) || !tokenSymbol) throw new Error('metadata hash: the node gives no token decimals or symbol');
  const o: MerkleizeOptions = {
    decimals, tokenSymbol,
    specVersion: Number(api.runtimeVersion.specVersion.toString()),
    specName: api.runtimeVersion.specName.toString(),
    ...(props!.ss58Format.isSome ? { base58Prefix: Number(String(props!.ss58Format.unwrap())) } : {}),
  };
  const merkleize = await load();
  const digest = merkleize(md.toU8a(), o).digest();
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error('metadata hash: the library did not give 32 bytes');
  const hex = toHex(digest);
  cache.set(md, hex);
  return hex;
}
