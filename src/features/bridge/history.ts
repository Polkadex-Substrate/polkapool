import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { MoveRecord, SellFacts } from './controller.ts';

const states = new Set(['unknown', 'source', 'delivery', 'delivered', 'approved', 'failed']);
const address = /^0x[0-9a-fA-F]{40}$/;
const evmAddress = (x: unknown): x is string => typeof x === 'string' && address.test(x);
const hash = /^0x[0-9a-fA-F]{64}$/;
const bytes = /^0x(?:[0-9a-fA-F]{2})+$/;
const amount = /^(0|[1-9]\d{0,38})$/;
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const object = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const localAddress = (x: unknown): x is string => typeof x === 'string' && /^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(x);

/** A saved sale keeps its reviewed figures; what happened is read again from the chain. */
function sellOf(x: unknown): SellFacts | null | undefined {
  if (x === null || x === undefined) return null;
  if (!object(x) || ![x.amountIn, x.minOut, x.quoteOut, x.tokenFee].every((v) => typeof v === 'string' && amount.test(v))) return undefined;
  return { amountIn: x.amountIn, minOut: x.minOut, quoteOut: x.quoteOut, tokenFee: x.tokenFee, actualOut: null, leftover: null };
}

/** Imported history is tracking input only. Every transaction with a hash
 * returns to source verification, even if storage claimed it was delivered. */
export function parseMoves(text: string, net: Readonly<PolkadexNetworkConfig>): { records: MoveRecord[]; rejected: number } {
  let input: unknown;
  try { if (text.length > 2_000_000) throw new Error('size'); input = JSON.parse(text); }
  catch { return { records: [], rejected: 1 }; }
  const rows = Array.isArray(input) ? input : [input];
  const records: MoveRecord[] = []; let rejected = 0;
  for (const r of rows) {
    if (!object(r) || !object(r.form) || !object(r.route)) { rejected++; continue; }
    const f = r.form, p = r.route, incoming = f.direction === 'in';
    if (r.network !== net.genesisHash || typeof r.id !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(r.id)
      || !states.has(r.state) || !count(r.created) || !count(r.firstBlock) || typeof r.approval !== 'boolean'
      || (!incoming && f.direction !== 'out') || !['PDEX', 'USDT'].includes(f.asset)
      || typeof f.text !== 'string' || f.text.length > 100 || typeof f.recipient !== 'string' || f.recipient.length > 60
      || typeof r.amount !== 'string' || !amount.test(r.amount) || typeof r.received !== 'string' || !amount.test(r.received)
      || typeof r.callHex !== 'string' || !bytes.test(r.callHex) || r.callHex.length > 10000
      || (r.hash !== null && (typeof r.hash !== 'string' || !hash.test(r.hash)))
      || (r.commitment !== null && (typeof r.commitment !== 'string' || !hash.test(r.commitment)))
      || p.asset !== f.asset || p.assetId !== (f.asset === 'PDEX' ? '0' : net.assets.USDT?.assetsPalletId)
      || p.localDecimals !== net.assets[f.asset as 'PDEX' | 'USDT']?.decimals
      || !count(p.evmDecimals) || p.evmDecimals > 30 || !count(p.spec)
      || typeof p.contract !== 'string' || !address.test(p.contract) || !localAddress(p.collector)
      || typeof p.tokenFee !== 'string' || !amount.test(p.tokenFee)
      || !(incoming ? evmAddress(r.sender) && localAddress(r.recipient) : localAddress(r.sender) && evmAddress(r.recipient))) {
      rejected++; continue;
    }
    if (incoming) {
      const tx = r.evmTx;
      if (!object(tx) || tx.from !== r.sender || !evmAddress(tx.to) || tx.data !== r.callHex
        || typeof tx.value !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(tx.value)) { rejected++; continue; }
    } else if (r.evmTx !== null || r.approval) { rejected++; continue; }
    const sell = sellOf(r.sell);
    if (sell === undefined || (sell && (incoming || f.asset !== 'USDT'))) { rejected++; continue; }
    const clean: MoveRecord = {
      id: r.id, network: r.network, form: { direction: f.direction, asset: f.asset, text: f.text, recipient: f.recipient },
      sender: r.sender, recipient: r.recipient, amount: r.amount, received: r.received,
      route: { asset: p.asset, assetId: p.assetId, contract: p.contract, localDecimals: p.localDecimals, evmDecimals: p.evmDecimals,
        tokenFee: BigInt(p.tokenFee), collector: p.collector, spec: p.spec },
      created: r.created, firstBlock: r.firstBlock, hash: r.hash, commitment: null, callHex: r.callHex, approval: r.approval,
      evmTx: incoming ? { from: r.evmTx.from, to: r.evmTx.to, data: r.evmTx.data, value: r.evmTx.value } : null,
      state: r.hash ? 'source' : r.state === 'failed' ? 'failed' : 'unknown', sell,
    };
    if (!records.some((v) => v.id === clean.id)) records.push(clean);
  }
  return { records, rejected };
}

export function encodeMoves(records: readonly MoveRecord[]): string {
  return JSON.stringify(records, (_, v) => typeof v === 'bigint' ? v.toString() : v);
}
