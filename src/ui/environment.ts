// Where the app is running, decided before anything renders. Pure functions
// over plain values so they are unit tested.

/** T15 clickjacking: meta CSP cannot set frame-ancestors, so refuse to run framed. */
export function isFramed(self: unknown, top: unknown): boolean {
  // Reading window.top can throw at the call site (main.tsx catches that).
  // Comparing already-read values cannot invoke a getter or conversion.
  return self !== top;
}

/**
 * T16 origin confusion: a path gateway (https://gw/ipfs/<cid>/) shares one
 * origin with every other site on it, so storage and wallet permissions are
 * shared. The app shows "open it at its own address" and turns approvals off.
 */
export function isPathGateway(pathname: string): boolean {
  return /^\/ip[fn]s\//.test(pathname);
}

export interface BuildInfo { version: string; commit: string; network: string }

/** The one console line at start (UX rule 7.2c: know which build is running). */
export function buildLine(b: BuildInfo): string {
  return `[polkapool] v${b.version} commit ${b.commit} network ${b.network}`;
}
