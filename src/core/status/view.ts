// What the Status page says (PRD FR-C2, FR-B9), decided without React. Pure;
// copy keys come back as strings and the screen fills them in (every key is
// checked to exist in test/unit/statusView.test.ts).

import { depthView, type DepthInput } from '../pool/depth.ts';
import { countryStop, type Feature, type StatusMode, type StatusState } from './statusFile.ts';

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
