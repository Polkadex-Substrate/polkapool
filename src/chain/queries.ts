// Chain reads (LLD 5.1). Thin: every value leaves as bigint or null, the
// logic stays in core. Duck-typed against polkadot.js codecs so tests use
// plain fakes; nothing here opens a connection.

import type { AssetKindJson } from '../core/encoding/assetKind.ts';
import type { AssetBalance, AssetStatus, NativeBalance } from '../core/amounts/balances.ts';

export interface CodecLike { toString(): string }
export interface OptionLike<T> { isNone: boolean; isSome: boolean; unwrap(): T }

const big = (x: CodecLike): bigint => BigInt(x.toString());

/** api.query.system.account(addr): data and consumers */
export async function readNativeBalance(api: any, address: string): Promise<NativeBalance> {
  const info = await api.query.system.account(address);
  const d = info.data;
  const consumers = info.consumers === undefined ? NaN : Number(info.consumers.toString());
  return { free: big(d.free), reserved: big(d.reserved), frozen: big(d.frozen), ...(Number.isInteger(consumers) && consumers >= 0 ? { consumers } : {}) };
}

/** The runtime's per-account consumer limit: the chain constant when exposed (system.maxConsumers), else `fallback`. */
export function readConsumerLimit(api: any, fallback: number): number {
  const raw = api?.consts?.system?.maxConsumers;
  const n = raw === undefined ? NaN : Number(raw.toString());
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * The block time in ms: BABE's expected block time, else twice the timestamp
 * pallet's minimum period (the slot rule), else `fallback` (audit MON-20).
 * A value from the chain is held within a quarter to four times `fallback`
 * (the configured time), so a node cannot switch the stall check off with a
 * huge value (review S5 L6).
 */
export function readBlockTimeMs(api: any, fallback: number): number {
  const num = (raw: unknown): number => (raw === undefined ? NaN : Number(String(raw)));
  const band = (ms: number): number => Math.min(fallback * 4, Math.max(fallback / 4, ms));
  const babe = num(api?.consts?.babe?.expectedBlockTime);
  if (Number.isInteger(babe) && babe > 0) return band(babe);
  const period = num(api?.consts?.timestamp?.minimumPeriod);
  return Number.isInteger(period) && period > 0 ? band(period * 2) : fallback;
}

const STATUS: readonly AssetStatus[] = ['Liquid', 'Frozen', 'Blocked'];

/** api.query.assets.account(id, addr): Option<{ balance, status }>. None is a real zero ("none"). */
export async function readAssetBalance(api: any, assetId: string, address: string): Promise<AssetBalance> {
  const opt: OptionLike<{ balance: CodecLike; status: CodecLike & { type?: string } }> = await api.query.assets.account(assetId, address);
  if (opt.isNone) return { balance: 0n, status: 'none' };
  const a = opt.unwrap();
  const raw = String(a.status.type ?? a.status.toString());
  const status = (STATUS as readonly string[]).includes(raw) ? (raw as AssetStatus) : 'Blocked'; // unknown status: spend nothing
  return { balance: big(a.balance), status };
}

export interface AssetInfo { supply: bigint; minBalance: bigint; isSufficient: boolean; status: string; decimals: number }

/** Asset details and metadata, for the start-up cross-checks (FR-G4, T7). null when the asset does not exist. */
export async function readAssetInfo(api: any, assetId: string): Promise<AssetInfo | null> {
  const [opt, meta] = await Promise.all([api.query.assets.asset(assetId), api.query.assets.metadata(assetId)]);
  if (opt.isNone) return null;
  const a = opt.unwrap();
  return {
    supply: big(a.supply),
    minBalance: big(a.minBalance),
    isSufficient: a.isSufficient.isTrue === true || String(a.isSufficient) === 'true',
    status: String(a.status.type ?? a.status.toString()),
    decimals: Number(meta.decimals.toString()),
  };
}

/** api.query.assetConversion.pools([a1, a2]) -> lpToken id, or null when no pool. */
export async function readPoolLpToken(api: any, a1: AssetKindJson, a2: AssetKindJson): Promise<string | null> {
  const opt = await api.query.assetConversion.pools([a1, a2]);
  if (opt.isNone) return null;
  return opt.unwrap().lpToken.toString();
}

/** api.query.poolAssets.asset(lp).supply (at `hash` when given), or null when the share token does not exist. */
export async function readLpSupply(api: any, lpTokenId: string, hash?: string): Promise<bigint | null> {
  const view = await atBlock(api, hash);
  const opt = await view.query.poolAssets.asset(lpTokenId);
  return opt.isNone ? null : big(opt.unwrap().supply);
}

/** api.query.poolAssets.account(lp, addr).balance (at `hash` when given); 0 when the account holds no share. */
export async function readLpBalance(api: any, lpTokenId: string, address: string, hash?: string): Promise<bigint> {
  const view = await atBlock(api, hash);
  const opt = await view.query.poolAssets.account(lpTokenId, address);
  return opt.isNone ? 0n : big(opt.unwrap().balance);
}

/** The api view at a block hash (all reads of one quote use the same hash). */
export async function atBlock(api: any, hash?: string): Promise<any> {
  return hash ? api.at(hash) : api;
}

/** AssetConversionApi_get_reserves(a1, a2) at `hash`: [reserve1, reserve2] in the order asked, or null (no pool). */
export async function readReserves(api: any, a1: AssetKindJson, a2: AssetKindJson, hash?: string): Promise<[bigint, bigint] | null> {
  const view = await atBlock(api, hash);
  const opt: OptionLike<[CodecLike, CodecLike]> = await view.call.assetConversionApi.getReserves(a1, a2);
  if (opt.isNone) return null;
  const [r1, r2] = opt.unwrap();
  return [big(r1), big(r2)];
}
