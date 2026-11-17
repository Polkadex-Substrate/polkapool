import type { AssetKey, PolkadexNetworkConfig } from '../../config/networks.ts';
import { checkSs58, type Blake2b512 } from '../../core/encoding/ss58.ts';
import { evmAddressProblem } from '../../core/bridge/evmAddress.ts';
import type { MoveForm } from './controller.ts';

export interface SwapCheckpoint {
  id: string; account: string; from: AssetKey; to: AssetKey; callHex: string;
  hash: string | null; firstBlock: number;
  sourceMoveId?: string;
  /** The reference was typed in and verified (audit UI-2); it can be changed until the swap result is known. */
  entered?: boolean;
}
/** The longest saved journey text that is read; a longer one is refused. */
export const JOURNEY_MAX = 20000;
export function readJourney(text: string, net: Readonly<PolkadexNetworkConfig>, hash: Blake2b512): { checkpoint: SwapCheckpoint; form: MoveForm } | null {
  try {
    if (text.length > JOURNEY_MAX) return null;
    const v = JSON.parse(text), c = v?.checkpoint, f = v?.form;
    const incoming = f?.direction === 'in';
    if (v?.network !== net.genesisHash || !c || !f || typeof c.id !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(c.id)
      || typeof c.account !== 'string' || !checkSs58(c.account, hash).ok || !['PDEX', 'USDT'].includes(c.from)
      || !['PDEX', 'USDT'].includes(c.to) || c.from === c.to || !net.assets[c.to as AssetKey]
      || typeof c.callHex !== 'string' || !/^0x(?:[a-fA-F0-9]{2})+$/.test(c.callHex) || c.callHex.length > 10000
      || (c.hash !== null && (typeof c.hash !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(c.hash)))
      || !Number.isSafeInteger(c.firstBlock) || c.firstBlock < 0
      || (incoming ? typeof c.sourceMoveId !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(c.sourceMoveId) : f.direction !== 'out')
      || f.asset !== (incoming ? c.from : c.to) || typeof f.text !== 'string' || f.text.length > 100
      || (f.recipient !== '' && evmAddressProblem(f.recipient) !== null)) return null;
    return { checkpoint: { id: c.id, account: c.account, from: c.from, to: c.to, callHex: c.callHex, hash: c.hash, firstBlock: c.firstBlock, ...(incoming ? { sourceMoveId: c.sourceMoveId } : {}), ...(c.entered === true ? { entered: true } : {}) },
      form: { direction: incoming ? 'in' : 'out', asset: f.asset, text: f.text, recipient: f.recipient } };
  } catch { return null; }
}
