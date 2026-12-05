// Status files signed before DECISIONS 262. The tools of that time put expiresAt in the body, and the testnet's
// files signed before the change carry it. Signed here the way those tools signed: ed25519 over the domain prefix
// and the exact body text, so a test sees the very bytes a holder's signature covers.
import { sign } from 'node:crypto';
import { loadPrivateKey, publicKeyHex, sha256Hex, type SigFile } from '../../scripts/release/lib/status.ts';
import { statusMessageBytes, type NetworkId, type StatusFile } from '../../src/core/status/statusFile.ts';

/** The body text the old status-sign.mjs wrote: its fields in its order, expiresAt right after issuedAt. */
export const legacyBody = (o: Record<string, unknown> = {}): string => JSON.stringify({
  v: 1, network: 'polkadex-testnet', seq: 1, issuedAt: 1_795_853_284, expiresAt: 1_796_371_685, mode: 'normal', off: [], messageKey: null, ...o,
});

/** A signature file as the old status-sign.mjs wrote it, from the text of a test key file. */
export function legacySigFile(body: string, pem: string): SigFile {
  const key = loadPrivateKey(pem, null);
  if (!key.ok) throw new Error(key.error);
  const { network } = JSON.parse(body) as { network: NetworkId };
  return { v: 1, network, body, bodySha256: sha256Hex(body), key: publicKeyHex(key.value), sig: `0x${sign(null, statusMessageBytes(body), key.value).toString('hex')}` };
}

/** The status file the old status-combine.mjs made from such signature files: the signatures sorted by key. */
export function legacyStatusFile(body: string, pems: readonly string[]): StatusFile {
  const sigs = pems.map((pem) => legacySigFile(body, pem)).map(({ key, sig }) => ({ key, sig }));
  return { body, sigs: sigs.sort((a, b) => (a.key < b.key ? -1 : 1)) };
}
