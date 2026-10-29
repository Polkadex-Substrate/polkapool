// Cross-check of pool reserves at a shared finalized block (LLD 3.5a step 2).
// Gathers facts from our endpoint and every independent endpoint in the
// network config, with a per-endpoint time limit; core/quotes/integrity.ts
// decides. An endpoint that does not answer, or answers for another network,
// is left out (never counted as agreement). Nothing here can make a swap
// pass: the worst a slow endpoint does is put the app in single-source mode.

import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import { decodeReservesResult, encodeGetReservesArgs, RUNTIME_API } from '../core/encoding/runtimeApi.ts';
import {
  judgeCrossCheck, sharedFinalized, type CrossCheckVerdict, type PoolReserves, type ReservesReport,
} from '../core/quotes/integrity.ts';
import type { RawRpc } from './rawRpc.ts';
import { readReserves } from './queries.ts';

/** What the cross-check needs from one endpoint. */
export interface EndpointReader {
  readonly endpoint: string;
  genesis(): Promise<string>;
  finalizedNumber(): Promise<number>;
  blockHash(n: number): Promise<string>;
  /** Reserves in pool order [PDEX, USDT] at `hash`; 'none' when the endpoint says there is no pool. */
  reserves(hash: string): Promise<PoolReserves | 'none'>;
}

/** Reader over a raw JSON-RPC connection (independent endpoints). */
export function rawReader(rpc: RawRpc, pdex: AssetKindJson, usdt: AssetKindJson): EndpointReader {
  return {
    endpoint: rpc.url,
    genesis: () => rpc.call<string>('chain_getBlockHash', [0]),
    async finalizedNumber() {
      const hash = await rpc.call<string>('chain_getFinalizedHead');
      const header = await rpc.call<{ number: string }>('chain_getHeader', [hash]);
      const n = Number.parseInt(String(header.number), 16);
      if (!Number.isSafeInteger(n) || n < 0) throw new Error('bad header number');
      return n;
    },
    blockHash: (n) => rpc.call<string>('chain_getBlockHash', [n]),
    async reserves(hash) {
      const hex = await rpc.call<string>('state_call', [RUNTIME_API.getReserves, encodeGetReservesArgs(pdex, usdt), hash]);
      const r = decodeReservesResult(hex);
      return r === null ? 'none' : [r[0], r[1]];
    },
  };
}

/** Reader over our own polkadot.js api (the primary endpoint). */
export function apiReader(api: any, endpoint: string, pdex: AssetKindJson, usdt: AssetKindJson): EndpointReader {
  return {
    endpoint,
    genesis: async () => String(api.genesisHash.toHex()),
    async finalizedNumber() {
      const hash = await api.rpc.chain.getFinalizedHead();
      const header = await api.rpc.chain.getHeader(hash);
      return Number(header.number.toString());
    },
    blockHash: async (n) => String((await api.rpc.chain.getBlockHash(n)).toHex()),
    async reserves(hash) {
      const r = await readReserves(api, pdex, usdt, hash);
      return r === null ? 'none' : [r[0], r[1]];
    },
  };
}

export interface CrossCheckTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

function limit<T>(p: Promise<T>, ms: number, t: CrossCheckTimers): Promise<T | null> {
  const { setTimeout: later, clearTimeout: cancel } = t;
  return new Promise((resolve) => {
    const h = later(() => resolve(null), ms);
    p.then((v) => { cancel(h); resolve(v); }, () => { cancel(h); resolve(null); });
  });
}

export interface CrossCheckRun extends CrossCheckVerdict {
  at: number | null;
  excluded: Array<{ endpoint: string; why: 'noAnswer' | 'wrongNetwork' }>;
}

/**
 * One cross-check round. `genesisHash` is the configured network genesis; an
 * independent endpoint on another network is excluded.
 */
export async function runCrossCheck(
  primary: EndpointReader, others: readonly EndpointReader[], genesisHash: string, timers: CrossCheckTimers, ms = 6000,
): Promise<CrossCheckRun> {
  const excluded: CrossCheckRun['excluded'] = [];
  const genesisOk = await Promise.all(others.map(async (o) => {
    const g = await limit(o.genesis(), ms, timers);
    if (g === null) { excluded.push({ endpoint: o.endpoint, why: 'noAnswer' }); return false; }
    if (g.toLowerCase() !== genesisHash.toLowerCase()) { excluded.push({ endpoint: o.endpoint, why: 'wrongNetwork' }); return false; }
    return true;
  }));
  const live = others.filter((_, i) => genesisOk[i]);
  const heads = await Promise.all([primary, ...live].map((r) => limit(r.finalizedNumber(), ms, timers)));
  const n = sharedFinalized({ endpoint: primary.endpoint, finalized: heads[0] ?? null }, live.map((r, i) => ({ endpoint: r.endpoint, finalized: heads[i + 1] ?? null })));
  const read = async (r: EndpointReader, answeredHead: boolean): Promise<ReservesReport> => {
    if (n === null || !answeredHead) return { endpoint: r.endpoint, hash: null, reserves: null };
    const hash = await limit(r.blockHash(n), ms, timers);
    if (hash === null) return { endpoint: r.endpoint, hash: null, reserves: null };
    const reserves = await limit(r.reserves(hash), ms, timers);
    return { endpoint: r.endpoint, hash: hash.toLowerCase(), reserves };
  };
  const [mine, ...theirs] = await Promise.all([primary, ...live].map((r, i) => read(r, heads[i] !== null)));
  for (const t of theirs) if (t.hash === null || t.reserves === null) excluded.push({ endpoint: t.endpoint, why: 'noAnswer' });
  const verdict = judgeCrossCheck(n, mine as ReservesReport, theirs);
  return { ...verdict, at: n, excluded };
}
