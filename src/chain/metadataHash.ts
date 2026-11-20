// Placeholder for roadmap S9-2 (red phase): the tests describe the behaviour.
export const METADATA_HASH_CODE = 'sign.MetadataHash';
export interface MetadataApi { runtimeMetadata: unknown; runtimeVersion: unknown; registry: unknown }
export type Merkleize = (bytes: Uint8Array, o: Record<string, unknown>) => { digest(): Uint8Array };
export function wantsMetadataHash(_wallets: readonly string[], _account: { source?: string }): boolean { return false; }
export async function metadataHashOf(_api: MetadataApi, _load?: () => Promise<Merkleize>): Promise<string> { throw new Error('not implemented'); }
