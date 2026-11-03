// Explicit runtime checks for states an action's preconditions rule out.
// Actions catch InvariantError and refuse with a plain notice, so nothing is
// ever sent on figures that turned out to be missing.

export class InvariantError extends Error {
  readonly what: string;
  constructor(what: string) {
    super(`Missing ${what}`);
    this.what = what;
    this.name = 'InvariantError';
  }
}

export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new InvariantError(what);
  return v;
}

export function mustAmount(v: unknown, what: string): bigint {
  if (typeof v !== 'bigint') throw new InvariantError(what);
  return v;
}
