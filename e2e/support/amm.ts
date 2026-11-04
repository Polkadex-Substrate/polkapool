// Reference pool maths for the e2e fake chain (not written yet: red).
export const LP_FEE = 3n;
export const MINT_MIN_LIQUIDITY = 100n;
export type PalletError = string;
export type Res<T> = { ok: true; v: T } | { ok: false; e: PalletError };
const notYet = (): never => { throw new Error('reference maths: not implemented'); };
export function amountOut(_a: bigint, _r1: bigint, _r2: bigint): Res<bigint> { return notYet(); }
export function amountIn(_a: bigint, _r1: bigint, _r2: bigint): Res<bigint> { return notYet(); }
export function quote(_a: bigint, _r1: bigint, _r2: bigint): Res<bigint> { return notYet(); }
export interface AddInput { desired1: bigint; desired2: bigint; min1: bigint; min2: bigint; reserve1: bigint; reserve2: bigint; supply: bigint; minBalance1: bigint; minBalance2: bigint }
export function addLiquidity(_a: AddInput): Res<{ amount1: bigint; amount2: bigint; minted: bigint }> { return notYet(); }
export interface RemoveInput { burn: bigint; min1: bigint; min2: bigint; reserve1: bigint; reserve2: bigint; supply: bigint; minBalance1: bigint; minBalance2: bigint }
export function removeLiquidity(_r: RemoveInput): Res<{ amount1: bigint; amount2: bigint }> { return notYet(); }
