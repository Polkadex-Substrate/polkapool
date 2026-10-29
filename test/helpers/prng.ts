// Seeded generator for property tests (no fast-check dependency). Same seed,
// same cases, so a failure is reproducible from the printed seed.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random bigint in [lo, hi], log-uniform in magnitude so small and huge values both appear. */
export function bigBetween(rnd: () => number, lo: bigint, hi: bigint): bigint {
  if (hi <= lo) return lo;
  const span = hi - lo;
  const bits = span.toString(2).length;
  const useBits = Math.max(1, Math.ceil(rnd() * bits));
  let v = 0n;
  for (let i = 0; i < useBits; i += 30) {
    v = (v << 30n) | BigInt(Math.floor(rnd() * 2 ** 30));
  }
  v &= (1n << BigInt(useBits)) - 1n;
  return lo + (v % (span + 1n));
}

export const SEED = 20261028;
export const CASES = 3000;
