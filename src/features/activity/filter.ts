import type { ActivityRecord } from '../../core/activity/activity.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { MoveRecord } from '../bridge/controller.ts';
import { symbolOf } from '../swap/format.ts';

export type ActivityFilter = 'all' | 'swap' | 'pool' | 'poolAdd' | 'poolRemove' | 'move' | 'moveIn' | 'moveOut' | 'approval';

export type ActivityOrder = 'newest' | 'oldest';

export type ActivityStatusFilter = 'all' | 'pending' | 'completed' | 'stopped';

function localStatus(r: ActivityRecord): ActivityStatusFilter {
  return r.state === 'finalized' ? 'completed'
    : ['rejected', 'failed', 'invalid', 'dropped'].includes(r.state) ? 'stopped' : 'pending';
}
function moveStatus(r: MoveRecord): ActivityStatusFilter {
  return r.state === 'delivered' || r.state === 'approved' ? 'completed'
    // An unreadable move is no longer followed (audit MON-12): it is listed with the stopped ones.
    : r.state === 'failed' || r.state === 'unreadable' ? 'stopped' : 'pending';
}

/** Literal terms only: search never interprets a reference as a regular expression. */
function search(query: string): (fields: readonly string[]) => boolean {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return (fields) => { const text = fields.join(' ').toLowerCase(); return terms.every((term) => text.includes(term)); };
}

/** Callers scope records first; default order is preserved, oldest-first sorts only the filtered copy. */
export function filterLocalActivity(records: readonly ActivityRecord[], net: Readonly<PolkadexNetworkConfig>, kind: ActivityFilter, query: string, status: ActivityStatusFilter = 'all', order: ActivityOrder = 'newest'): ActivityRecord[] {
  const matches = search(query);
  const filtered = records.filter((r) => (kind === 'all' || kind === r.kind || (kind === 'pool' && r.kind !== 'swap'))
    && (status === 'all' || status === localStatus(r)) && matches([net.label, net.id, r.account, r.id, r.supportCode, r.legs[0].txHash ?? '', 'PDEX', 'USDT', symbolOf(net, 'PDEX'), symbolOf(net, 'USDT')]));
  return order === 'oldest' ? filtered.sort((a, b) => a.createdMs - b.createdMs) : filtered;
}

export function filterMoves(records: readonly MoveRecord[], net: Readonly<PolkadexNetworkConfig>, kind: ActivityFilter, query: string, status: ActivityStatusFilter = 'all', order: ActivityOrder = 'newest'): MoveRecord[] {
  const matches = search(query);
  const filtered = records.filter((r) => {
    const action = r.approval ? 'approval' : r.form.direction === 'in' ? 'moveIn' : 'moveOut';
    return (kind === 'all' || kind === 'move' || kind === action)
      && (status === 'all' || status === moveStatus(r)) && matches([
      net.label, net.id, net.bridge?.chainName ?? '',
      r.sender, r.recipient, r.id, r.hash ?? '', r.commitment ?? '', r.form.asset, symbolOf(net, r.form.asset),
      ...(r.sell ? ['PDEX', symbolOf(net, 'PDEX')] : []),
    ]);
  });
  return order === 'oldest' ? filtered.sort((a, b) => a.created - b.created) : filtered;
}
