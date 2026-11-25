import { encodeAddress } from '@polkadot/util-crypto';

/** Public discovery-only identities shared by the browser fixture and its regression test. */
export const TYPEAHEAD_ACCOUNTS = [
  { address: encodeAddress(new Uint8Array(32).fill(0x11), 88), name: 'Alice', type: 'sr25519' },
  { address: encodeAddress(new Uint8Array(32).fill(0x22), 88), name: 'Main account', type: 'sr25519' },
];
