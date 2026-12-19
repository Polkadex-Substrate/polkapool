// Signed status files for the e2e suite, made with throwaway test keys and the
// release tooling's own signing code, so a file that is "valid" here is one the
// app's verifier accepts (test/e2eSupport proves that, and proves each broken
// variant is refused for the intended reason).
import { bodyFromIntent, loadPrivateKey, signBody, statusFileText, type StatusIntent } from '../../scripts/release/lib/status.ts';
import type { NetworkId, StatusFile } from '../../src/core/status/statusFile.ts';
import { NETWORKS } from '../../src/config/networks.ts';

export type StatusScenario =
  | 'valid' | 'swapsClosed' | 'halt' | 'unknownMessage' | 'badSignature' | 'oneSignature' | 'wrongNetwork' | 'missing' | 'unreachable'
  | 'legacyExpired';

export type StatusResponse =
  | { kind: 'file'; text: string }
  | { kind: 'http'; status: number }
  | { kind: 'abort' };

/**
 * The sequence every signed fixture carries: 1, or the network's status.minSeq when a release raised it (DECISIONS
 * 264, review M1), so the fixtures stay files this build accepts and raising minSeq needs no edit here.
 */
export function fixtureSeq(network: NetworkId): number {
  return Math.max(1, NETWORKS[network].status.minSeq);
}

function intentFor(scenario: StatusScenario, network: NetworkId, nowS: number): StatusIntent {
  const base: StatusIntent = {
    network, sequence: fixtureSeq(network), issuedAt: nowS - 60,
    swapsOpen: true, poolOpen: true, moveOpen: true, message: null,
  };
  switch (scenario) {
    case 'swapsClosed': return { ...base, swapsOpen: false };
    case 'halt': return { ...base, swapsOpen: false, poolOpen: false, moveOpen: false, message: 'investigating' };
    // Deliberately outside the app copy allowlist, but signed correctly so
    // the app rejects the message schema rather than the signatures.
    case 'unknownMessage': return { ...base, message: 'e2eUnknown' };
    case 'wrongNetwork': return { ...base, network: network === 'polkadex' ? 'polkadex-testnet' : 'polkadex' };
    default: return base;
  }
}

const DAY = 86_400;

/**
 * A body as the tools wrote it before DECISIONS 262, expiresAt and all (the testnet's files of that time have it).
 * This one's expiresAt passed a day ago: the app reads the field and never enforces it.
 */
function legacyBody(network: NetworkId, nowS: number): string {
  return JSON.stringify({ v: 1, network, seq: fixtureSeq(network), issuedAt: nowS - 8 * DAY, expiresAt: nowS - DAY, mode: 'normal', off: [], messageKey: null });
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
  const body = scenario === 'legacyExpired' ? legacyBody(network, nowS) : bodyFromIntent(intentFor(scenario, network, nowS));
  const signers = scenario === 'oneSignature' ? keys.slice(0, 1) : keys.slice(0, 2);
  const sigs = signers.map((k) => signBody(body, k)).map((s) => ({ key: s.key, sig: s.sig }));
  if (scenario === 'badSignature') {
    // Flip the first byte of each signature: well-formed, but not a signature of this body.
    for (const s of sigs) s.sig = `0x${((parseInt(s.sig.slice(2, 4), 16) ^ 0xff) & 0xff).toString(16).padStart(2, '0')}${s.sig.slice(4)}`;
  }
  const file: StatusFile = { body, sigs };
  return { kind: 'file', text: statusFileText(file) };
}

