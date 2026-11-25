// Signed status files for the e2e suite, made with throwaway test keys and the
// release tooling's own signing code, so a file that is "valid" here is one the
// app's verifier accepts (test/e2eSupport proves that, and proves each broken
// variant is refused for the intended reason).
import { bodyFromIntent, loadPrivateKey, signBody, statusFileText, type StatusIntent } from '../../scripts/release/lib/status.ts';
import type { NetworkId, StatusFile } from '../../src/core/status/statusFile.ts';

export type StatusScenario =
  | 'valid' | 'halt' | 'expired' | 'expiring' | 'unknownMessage' | 'badSignature' | 'oneSignature' | 'wrongNetwork' | 'missing' | 'unreachable';

export type StatusResponse =
  | { kind: 'file'; text: string }
  | { kind: 'http'; status: number }
  | { kind: 'abort' };

const DAY = 24 * 3600;

function intentFor(scenario: StatusScenario, network: NetworkId, nowS: number): StatusIntent {
  const base: StatusIntent = {
    network, sequence: 1, issuedAt: nowS - 60, expiresAt: nowS + 6 * DAY,
    swapsOpen: true, poolOpen: true, moveOpen: true, message: null,
  };
  switch (scenario) {
    case 'halt': return { ...base, swapsOpen: false, poolOpen: false, moveOpen: false, message: 'investigating' };
    case 'expired': return { ...base, issuedAt: nowS - 9 * DAY, expiresAt: nowS - 2 * DAY };
    case 'expiring': return { ...base, expiresAt: nowS + 60 };
    // Deliberately outside the app copy allowlist, but signed correctly so
    // the app rejects the message schema rather than the signatures.
    case 'unknownMessage': return { ...base, message: 'e2eUnknown' };
    case 'wrongNetwork': return { ...base, network: network === 'polkadex' ? 'polkadex-testnet' : 'polkadex' };
    default: return base;
  }
}

/** The text the status host would serve for a scenario, or how it would fail. pems: the three throwaway test keys. */
export function statusResponse(scenario: StatusScenario, pems: readonly string[], network: NetworkId, nowS: number): StatusResponse {
  if (scenario === 'missing') return { kind: 'http', status: 404 };
  if (scenario === 'unreachable') return { kind: 'abort' };
  const keys = pems.map((pem) => {
    const k = loadPrivateKey(pem, null);
    if (!k.ok) throw new Error(`test key unreadable: ${k.error}`);
    return k.value;
  });
  const body = bodyFromIntent(intentFor(scenario, network, nowS));
  const signers = scenario === 'oneSignature' ? keys.slice(0, 1) : keys.slice(0, 2);
  const sigs = signers.map((k) => signBody(body, k)).map((s) => ({ key: s.key, sig: s.sig }));
  if (scenario === 'badSignature') {
    // Flip the first byte of each signature: well-formed, but not a signature of this body.
    for (const s of sigs) s.sig = `0x${((parseInt(s.sig.slice(2, 4), 16) ^ 0xff) & 0xff).toString(16).padStart(2, '0')}${s.sig.slice(4)}`;
  }
  const file: StatusFile = { body, sigs };
  return { kind: 'file', text: statusFileText(file) };
}

