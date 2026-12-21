// A failed connection attempt to plain copy (Status page). Import-free.
// The library's own text (timeouts, socket codes, endpoint lists) is kept as
// the technical detail behind a "Details" disclosure, never the main line.

export interface ConnectionErrorView {
  /** Copy key for the plain line. */
  key: 'status.error.sessionLoad' | 'status.error.timeout' | 'status.error.unreachable' | 'status.error.wrongNetwork';
  /** The technical text, for support. */
  detail: string;
}

interface AttemptLike { result: string }

function attemptsOf(e: unknown): AttemptLike[] | null {
  if (!e || typeof e !== 'object' || !('attempts' in e)) return null;
  const a = (e as { attempts: unknown }).attempts;
  return Array.isArray(a) ? a.filter((x): x is AttemptLike => !!x && typeof x === 'object' && typeof (x as AttemptLike).result === 'string') : null;
}

export function connectionErrorView(e: unknown): ConnectionErrorView {
  const detail = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const attempts = attemptsOf(e);
  if (attempts && attempts.length > 0 && attempts.every((a) => a.result === 'wrong-network')) return { key: 'status.error.wrongNetwork', detail };
  const timedOut = attempts ? attempts.some((a) => a.result === 'timeout') : /did not finish|within \d+ ?ms|timed? ?out|No response/i.test(detail);
  return { key: timedOut ? 'status.error.timeout' : 'status.error.unreachable', detail };
}
