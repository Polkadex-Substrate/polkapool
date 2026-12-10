// Content Security Policy, generated from the network config at build time
// (LLD 7.2), so an endpoint cannot be added without the CSP following it.
// Delivered as a <meta http-equiv> in index.html (guard csp-present.sh);
// a response header is added at the gateway when it allows one (spike S5).
//
// Meta CSP cannot set frame-ancestors; src/main.tsx carries a frame-buster.
//
// buildCsp is the strict policy and is the only one a build (vite build) ever
// ships. buildDevCsp is for `npm run dev` only: Vite's dev server delivers
// every imported stylesheet as a JS module that injects a <style> element,
// adds an inline <script type="module"> (the React refresh preamble) to the
// page, and talks to the browser over a websocket. The strict policy blocks
// all three, so the dev page rendered with no CSS. The dev policy relaxes only
// those directives and keeps everything else, notably connect-src, so a new
// endpoint missing from the network config still fails in dev.

import type { PolkadexNetworkConfig } from './networks.ts';

function origin(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}`;
}

export function connectSources(c: PolkadexNetworkConfig): string[] {
  const list = new Set<string>(["'self'"]);
  for (const u of [...c.rpc.endpoints, ...c.rpc.crossCheck, ...c.rpc.userSelectable]) list.add(origin(u));
  list.add(origin(c.status.url));
  if (c.bridge) list.add(origin(c.bridge.rpcUrl));
  if (c.historyIndexerUrl && c.features.historyIndexer) list.add(origin(c.historyIndexerUrl));
  if (c.faucetUrl) list.add(origin(c.faucetUrl)); // testnet only (DECISIONS 278)
  return [...list];
}

/**
 * The problems in a built connect-src, given the entries the config produces:
 * an entry the config does not produce, or a configured one that is missing.
 * Used by the csp-present guard (scripts/guards/csp-connect.mts).
 */
export function connectProblems(built: readonly string[], expected: readonly string[]): string[] {
  const problems: string[] = [];
  for (const src of built) {
    if (!expected.includes(src)) problems.push(`connect-src has ${src}, which the network config does not produce (src/config/csp.ts connectSources)`);
  }
  for (const src of expected) {
    if (!built.includes(src)) problems.push(`connect-src is missing ${src}, which the network config requires`);
  }
  return problems;
}

export function buildCsp(c: PolkadexNetworkConfig): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'none'"]],
    ['script-src', ["'self'", "'wasm-unsafe-eval'"]],
    ['style-src', ["'self'"]],
    ['img-src', ["'self'", 'data:']],
    ['font-src', ["'self'"]],
    ['connect-src', connectSources(c)],
    ['object-src', ["'none'"]],
    ['base-uri', ["'none'"]],
    ['form-action', ["'none'"]],
    ['manifest-src', ["'self'"]],
  ];
  if (c.features.hbSdkWorker) directives.push(['worker-src', ['blob:']]);
  return directives.map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
}

const DEV_WS = ['ws://localhost:*', 'ws://127.0.0.1:*'];

export function buildDevCsp(c: PolkadexNetworkConfig): string {
  return buildCsp(c)
    .split('; ')
    .map((d) => {
      if (d.startsWith('style-src ')) return "style-src 'self' 'unsafe-inline'";
      if (d.startsWith('script-src ')) return "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
      if (d.startsWith('connect-src ')) return `${d} ${DEV_WS.join(' ')}`;
      return d;
    })
    .join('; ');
}

// The policy for a vite command: a build always gets the strict one.
export function cspForCommand(command: 'build' | 'serve', c: PolkadexNetworkConfig): string {
  return command === 'build' ? buildCsp(c) : buildDevCsp(c);
}
