// Signature check for the status file (LLD 3.14). The 2-of-3 rule, expiry
// and rollback live in core/status; this adapter only answers "is this one
// signature valid for this key over these bytes", with @polkadot/util-crypto,
// which is already in the bundle. sr25519 and ed25519 only.
//
// TODO(M7): fetch, cache with seq in localStorage, re-check before each new
// operation, and the offline signing script (scripts/status/sign.ts) with the
// key ceremony. Until testnet keys exist the config has publicKeys: null and
// verifyStatus returns 'noKeys', so new operations stay off (fail closed).

import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto';
import type { SigVerifier } from '../core/status/statusFile.ts';

export async function statusVerifier(): Promise<SigVerifier> {
  await cryptoWaitReady();
  return (message, sigHex, keyHex) => {
    try {
      const r = signatureVerify(message, sigHex, keyHex);
      return r.isValid && (r.crypto === 'sr25519' || r.crypto === 'ed25519');
    } catch {
      return false;
    }
  };
}
