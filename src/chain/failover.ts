// Endpoint order and reconnect backoff. Pure.

/** Backoff steps in ms (LLD 3.3): 1, 2, 4, 8, then 15 s, each with +-20% jitter. */
export const BACKOFF_STEPS_MS: readonly number[] = Object.freeze([1000, 2000, 4000, 8000, 15000]);

export function backoffMs(attempt: number, random: () => number): number {
  const base = BACKOFF_STEPS_MS[Math.min(Math.max(attempt, 0), BACKOFF_STEPS_MS.length - 1)] as number;
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.round(base * (0.8 + 0.4 * r));
}

/**
 * Order to try endpoints in: the user's choice first if it is in the
 * allow-listed set (no free-form URLs, PRD NFR-6), then the configured order
 * (free endpoints first). `startAfter` rotates the list on reconnect so a
 * dead first endpoint is not retried before the others.
 */
export function endpointOrder(endpoints: readonly string[], userSelectable: readonly string[], preferred?: string, startAfter?: string): string[] {
  let list = [...endpoints];
  if (preferred && userSelectable.includes(preferred)) list = [preferred, ...list.filter((u) => u !== preferred)];
  if (startAfter) {
    const i = list.indexOf(startAfter);
    if (i >= 0 && list.length > 1) list = [...list.slice(i + 1), ...list.slice(0, i + 1)];
  }
  return list;
}
