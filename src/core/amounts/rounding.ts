// Integer rounding helpers. Every money value in this app is a bigint in base
// units; these are the only places a division happens, and each one says which
// way it rounds. Import-free (core rule).

export const U128_MAX: bigint = 2n ** 128n - 1n;
export const BPS_DENOMINATOR = 10_000n;

function assertNonNegative(name: string, v: bigint): void {
  if (v < 0n) throw new RangeError(`${name} must not be negative`);
}

function assertPositive(name: string, v: bigint): void {
  if (v <= 0n) throw new RangeError(`${name} must be positive`);
}

/** floor(a / d) for a >= 0, d > 0. */
export function divDown(a: bigint, d: bigint): bigint {
  assertNonNegative('a', a);
  assertPositive('d', d);
  return a / d;
}

/** ceil(a / d) for a >= 0, d > 0. */
export function divUp(a: bigint, d: bigint): bigint {
  assertNonNegative('a', a);
  assertPositive('d', d);
  return (a + d - 1n) / d;
}

/** floor(a * b / d). */
export function mulDivDown(a: bigint, b: bigint, d: bigint): bigint {
  assertNonNegative('b', b);
  return divDown(a * b, d);
}

/** ceil(a * b / d). */
export function mulDivUp(a: bigint, b: bigint, d: bigint): bigint {
  assertNonNegative('b', b);
  return divUp(a * b, d);
}

function bpsBig(bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0) throw new RangeError('bps must be a non-negative integer');
  return BigInt(bps);
}

/** floor(v * bps / 10000). */
export function bpsDown(v: bigint, bps: number): bigint {
  return mulDivDown(v, bpsBig(bps), BPS_DENOMINATOR);
}

/** ceil(v * bps / 10000). */
export function bpsUp(v: bigint, bps: number): bigint {
  return mulDivUp(v, bpsBig(bps), BPS_DENOMINATOR);
}

/** 10^n as bigint, n a small non-negative integer. */
export function pow10(n: number): bigint {
  if (!Number.isInteger(n) || n < 0 || n > 77) throw new RangeError('pow10 exponent out of range');
  return 10n ** BigInt(n);
}

/** Integer square root, floor(sqrt(n)), for n >= 0 (Newton's method). */
export function isqrt(n: bigint): bigint {
  assertNonNegative('n', n);
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}
