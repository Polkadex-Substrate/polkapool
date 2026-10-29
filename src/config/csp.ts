// Content Security Policy, generated from the network config at build time
// (LLD 7.2), so an endpoint cannot be added without the CSP following it.
// Delivered as a <meta http-equiv> in index.html (guard csp-present.sh);
// a response header is added at the gateway when it allows one (spike S5).
//
// Meta CSP cannot set frame-ancestors; src/main.tsx carries a frame-buster.

import type { PolkadexNetworkConfig } from './networks.ts';

function origin(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}`;
}

export function connectSources(c: PolkadexNetworkConfig): string[] {
  const list = new Set<string>(["'self'"]);
  for (const u of [...c.rpc.endpoints, ...c.rpc.crossCheck, ...c.rpc.userSelectable]) list.add(origin(u));
  list.add(origin(c.status.url));
  if (c.historyIndexerUrl && c.features.historyIndexer) list.add(origin(c.historyIndexerUrl));
  return [...list];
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
