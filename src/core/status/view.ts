// What the Status page says (PRD FR-C2, FR-B9), decided without React. Pure;
// copy keys come back as strings and the screen fills them in (every key is
// checked to exist in test/unit/statusView.test.ts).

import { depthView, type DepthInput } from '../pool/depth.ts';
import { countryStop, FEATURES, type Feature, type StatusMode, type StatusState } from './statusFile.ts';

export type DirectionKind = 'open' | 'paused' | 'unavailable' | 'unknown';
export interface DirectionView { kind: DirectionKind; whyKey: string }

export interface DirectionInput {
  /** The network has a transfer setup at all (mainnet has none yet). */
  configured: boolean;
  /** This build's feature flag for the direction. */
  flag: boolean;
  /** The connected runtime has what moves need; null while there is no connection. */
  capable: boolean | null;
  /** The status gate's answer for this direction right now. */
  allowed: boolean;
  status: StatusState;
  feature: Feature;
}

/** Order matters: the most permanent reason is named first. */
export function directionView(i: DirectionInput): DirectionView {
  if (!i.configured) return { kind: 'unavailable', whyKey: 'status.dir.why.network' };
  if (!i.flag) return { kind: 'unavailable', whyKey: 'status.dir.why.off' };
  if (i.capable === null) return { kind: 'unknown', whyKey: 'status.dir.why.connecting' };
  if (!i.capable) return { kind: 'unavailable', whyKey: 'status.dir.why.upgrade' };
  if (i.allowed) return { kind: 'open', whyKey: 'status.dir.why.open' };
  if (i.status.kind === 'unverified') return { kind: 'paused', whyKey: 'status.dir.why.unverified' };
  const stop = countryStop(i.status);
  if (stop) return { kind: 'paused', whyKey: stop === 'listed' ? 'status.dir.why.country' : 'status.dir.why.countryUnknown' };
  if (i.status.body.mode === 'halt') return { kind: 'paused', whyKey: 'status.dir.why.halt' };
  if (i.status.body.off.includes(i.feature)) return { kind: 'paused', whyKey: 'status.dir.why.switch' };
  return { kind: 'paused', whyKey: 'status.dir.why.refresh' };
}

/** The Help sentence for the move-out state: the same view Status shows in its "Moves out of Polkadex" row. */
export function helpMoveOutKey(v: DirectionView): string {
  if (v.kind === 'open') return 'help.moveOut.open';
  if (v.kind === 'paused') return 'help.moveOut.paused';
  if (v.kind === 'unknown') return 'help.moveOut.connecting';
  if (v.whyKey === 'status.dir.why.upgrade') return 'help.moveOut.upgrade';
  if (v.whyKey === 'status.dir.why.off') return 'help.moveOut.off';
  return 'help.moveOut.none';
}

/** What the first line of Status says. Every kind has its sentence in status.now.<kind>. */
export type OverallKind = 'open' | 'some' | 'paused' | 'checking' | 'poolUnknown' | 'offline' | 'notSetUp' | 'unverified' | 'approvals' | 'country' | 'countryUnknown';
export interface OverallView { kind: OverallKind; tone: 'ok' | 'wait' | 'bad'; off: Feature[] }
export interface OverallInput {
  connection: 'up' | 'starting' | 'down';
  status: StatusState;
  /** The last verified answer is recent enough to act on. */
  recent: boolean;
  /** Approvals on Polkadex: null while that is still being checked. */
  signing: boolean | null;
  /** The runtime can swap. */
  swapReady: boolean;
  pool: PoolStatusView['kind'];
  /** This build's flag and the status gate, for each operation. */
  allowed: Record<Feature, boolean>;
  moveIn: DirectionKind;
  moveOut: DirectionKind;
}

/**
 * The one-line answer to "does it work?". It says "open" only when every part was read and is open:
 * anything still loading or not readable is said as such, never as working (#522).
 */
export function overallView(i: OverallInput): OverallView {
  const say = (kind: OverallKind, tone: OverallView['tone'] = 'bad', off: Feature[] = []): OverallView => ({ kind, tone, off });
  if (i.connection === 'down') return say('offline');
  if (i.connection === 'starting') return say('checking', 'wait');
  // A development build may run without status keys; then the gate answers yes and the parts below decide.
  if (i.status.kind === 'unverified' && !i.allowed.swap) {
    return i.status.reason === 'notYetRead' ? say('checking', 'wait') : say(i.status.reason === 'noKeys' ? 'notSetUp' : 'unverified');
  }
  const stop = countryStop(i.status);
  if (stop) return say(stop === 'listed' ? 'country' : 'countryUnknown');
  if ((i.status.kind === 'verified' && !i.recent) || i.signing === null) return say('checking', 'wait');
  if (!i.signing) return say('approvals');
  if (i.pool === 'loading' || i.moveIn === 'unknown' || i.moveOut === 'unknown') return say('checking', 'wait');
  const own: Record<Feature, boolean> = {
    ...i.allowed, swap: i.allowed.swap && i.swapReady && i.pool !== 'none', moveIn: i.moveIn === 'open', moveOut: i.moveOut === 'open',
  };
  // A guided route is named only when its own switch is the reason, not when one of its steps already is.
  if (!own.swap || !own.moveIn) own.routeBuy = true;
  if (!own.swap || !own.moveOut) own.routeSell = true;
  const off = FEATURES.filter((f) => !own[f]);
  if (off.length === 0) return i.pool === 'unknown' ? say('poolUnknown', 'wait') : say('open', 'ok');
  return off.length === 4 && !off.some((f) => f === 'routeBuy' || f === 'routeSell') ? say('paused') : say('some', 'bad', off);
}

export type FileView =
  | { kind: 'verified'; mode: StatusMode; seq: number; signed: string; off: Feature[]; messageKey: string | null; blockedCountries?: string[] }
  | { kind: 'unverified'; reasonKey: string };

export function fileView(st: StatusState): FileView {
  if (st.kind === 'unverified') return { kind: 'unverified', reasonKey: `status.file.unverified.${st.reason}` };
  const b = st.body;
  return { kind: 'verified', mode: b.mode, seq: b.seq, signed: formatUtc(b.issuedAt), off: b.off, messageKey: b.messageKey, ...(b.blockedCountries ? { blockedCountries: b.blockedCountries } : {}) };
}

/** "2026-11-04 09:30 UTC" from unix seconds. */
export function formatUtc(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export type PoolStatusView =
  | { kind: 'loading' | 'unknown' | 'none' }
  | { kind: 'value'; reservePdex: bigint; reserveUsdt: bigint };

export function poolStatusView(i: DepthInput): PoolStatusView {
  const d = depthView(i);
  if (d.kind !== 'value') return { kind: d.kind };
  return { kind: 'value', reservePdex: i.state!.reservePdex, reserveUsdt: i.state!.reserveUsdt };
}
