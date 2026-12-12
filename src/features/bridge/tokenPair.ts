import type { AssetKey } from '../../config/networks.ts';
import type { Direction } from './controller.ts';
import type { RouteKind } from './route.ts';

// Identities relative to the active build's Polkadex and its configured
// bridge peer. Display names and token symbols never select a journey.
type Balance = { network: 'local' | 'remote'; asset: AssetKey };
interface Gates {
  swap: boolean;
  allows(direction: Direction): boolean;
  allowsRoute(direction: Direction): boolean;
}
export const pairReasons = {
  same: 'route.blocked.same',
  remote: 'route.blocked.remote',
  move: 'route.blocked.move',
  swap: 'route.blocked.swap',
  route: 'route.blocked.route',
} as const;

type Plan =
  | { blocked: keyof typeof pairReasons }
  | { kind: 'swap'; from: AssetKey }
  | { kind: 'move'; direction: Direction; asset: AssetKey; swap: 'before' | 'after' | null; preset: RouteKind | null };

/** Preview only. Review and wallet checks still use the live controllers. */
export function planPair(from: Balance, to: Balance, gates: Gates): Plan {
  const mixed = from.asset !== to.asset;
  if (from.network === to.network) {
    if (!mixed) return { blocked: 'same' };
    if (from.network === 'remote') return { blocked: 'remote' };
    return gates.swap ? { kind: 'swap', from: from.asset } : { blocked: 'swap' };
  }
  const incoming = from.network === 'remote';
  const direction = incoming ? 'in' : 'out';
  if (!gates.allows(direction)) return { blocked: 'move' };
  if (!mixed) return { kind: 'move', direction, asset: from.asset, swap: null, preset: null };
  if (!gates.swap) return { blocked: 'swap' };
  if (!gates.allowsRoute(direction)) return { blocked: 'route' };
  // The remote balance determines which asset crosses the bridge.
  // Only USDT has named presets. Keep PDEX on the optional two-step path.
  const asset = incoming ? from.asset : to.asset;
  const preset = asset === 'USDT' ? (incoming ? 'buy' : 'sell') : null;
  return { kind: 'move', direction, asset, swap: incoming ? 'after' : 'before', preset };
}
