// Test fixtures: the fake chain, the signed status host, and a watcher that
// records what a user would call a broken page (console errors, uncaught
// errors, requests to hosts the app has no business calling); CSP violations
// are read with cspViolations(page).
import { test as base, expect, type Page, type WebSocketRoute } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { createRpcHandler, loadFixture, type HandlerOptions } from './fakeChain.ts';
import { statusResponse, type StatusScenario } from './status.ts';
import { PEMS_ENV } from './constants.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { connectionPattern } from './connectionPattern.ts';
import { COPY } from '../../src/copy/en.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURE = loadFixture(ROOT);

/** The testnet RPC origin the app is allowed to open (its CSP connect-src lists it). */
// Chromium reports URLs in WHATWG-normalised form (trailing slash), so compare normalised on both sides.
export const RPC_WS_URL = new URL(TESTNET.rpc.endpoints[0]!).href;
const STATUS_URL = new URL(TESTNET.status.url).href;
const APP_HOST = '127.0.0.1';

export type ChainMode = 'ok' | 'refuse' | 'silent' | 'wrongGenesis';

export class ChainControl {
  mode: ChainMode = 'ok';
  connections = 0;
  readonly sockets = new Set<WebSocketRoute>();
  /**
   * When set, each socket is served by this instead of the stateless start-up
   * fake (the flows' stateful chain, e2e/support/flowFixtures.ts).
   */
  attach: ((send: (message: string) => void) => { message(text: string): void; close(): void }) | null = null;
  /** Closes every open socket from the server side, like a dropped connection. */
  drop(): void {
    for (const ws of [...this.sockets]) ws.close({ code: 1006, reason: 'e2e dropped' });
    this.sockets.clear();
  }
}

export class StatusControl {
  scenario: StatusScenario = 'valid';
  requests = 0;
  /** Responses fully handed back to the browser. Unlike requests, this excludes a route still in flight. */
  responses = 0;
  /**
   * When the served file was signed: fixed for the test, as a real host serves
   * one signed file until it is re-signed. Signing on every request would give
   * the same sequence number a new body each second, which the app refuses as
   * a rollback the second time it reads (before every wallet request).
   */
  readonly signedAtS = Math.floor(Date.now() / 1000);
}

export interface Watch {
  consoleErrors: string[];
  pageErrors: string[];
  /** Hostnames of HTTP requests that were not for the app itself or the status file. */
  strayRequests: string[];
  /** WebSocket URLs the page opened. */
  sockets: string[];
}

interface Fixtures {
  chain: ChainControl;
  statusHost: StatusControl;
  watch: Watch;
}

function testPems(): string[] {
  const raw = process.env[PEMS_ENV];
  if (!raw) throw new Error(`${PEMS_ENV} is not set; the e2e global setup did not run`);
  return JSON.parse(raw) as string[];
}

/** Routes a page through the fake chain and the status host, and records what breaks into `watch`. A test that
 * opens a second page wires it with this. */
export async function wire(page: Page, chain: ChainControl, statusHost: StatusControl, watch: Watch): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} blocked ${e.blockedURI}`);
    });
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location().url;
    // A request this harness refused (stray host) is reported by strayRequests, once, not here as well.
    if (/Failed to load resource/.test(m.text()) && url && !url.startsWith(`http://${APP_HOST}`)) return;
    watch.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => watch.pageErrors.push(String(e)));

  await page.routeWebSocket(/.*/, (ws) => {
    watch.sockets.push(new URL(ws.url()).href);
    chain.connections += 1;
    if (chain.mode === 'refuse') { ws.close({ code: 1006, reason: 'e2e refused' }); return; }
    chain.sockets.add(ws);
    const served = chain.attach ? chain.attach((out) => ws.send(out)) : null;
    ws.onClose(() => { chain.sockets.delete(ws); served?.close(); });
    const handle = createRpcHandler(FIXTURE, chain.mode === 'wrongGenesis' ? { wrongGenesis: true } satisfies HandlerOptions : {});
    ws.onMessage((message) => {
      if (chain.mode === 'silent') return;
      if (served) { served.message(String(message)); return; }
      for (const out of handle(String(message))) ws.send(out);
    });
  });

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === APP_HOST) { await route.continue(); return; }
    if (route.request().url() === STATUS_URL) {
      statusHost.requests += 1;
      const res = statusResponse(statusHost.scenario, testPems(), TESTNET.id, statusHost.signedAtS);
      const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
      if (res.kind === 'abort') { await route.abort('failed'); return; }
      if (res.kind === 'http') await route.fulfill({ status: res.status, headers: cors, body: '' });
      else await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: res.text });
      statusHost.responses += 1;
      return;
    }
    watch.strayRequests.push(url.hostname);
    await route.abort('blockedbyclient');
  });
}

export const test = base.extend<Fixtures>({
  chain: async ({}, use) => { await use(new ChainControl()); },
  statusHost: async ({}, use) => { await use(new StatusControl()); },
  watch: async ({}, use) => { await use({ consoleErrors: [], pageErrors: [], strayRequests: [], sockets: [] }); },
  page: async ({ page, chain, statusHost, watch }, use) => {
    await wire(page, chain, statusHost, watch);
    await use(page);
  },
});

export { expect };

/** Opens a hash route and waits for the page heading. */
export async function open(page: Page, hash: string, heading: string): Promise<void> {
  await page.goto(`/#${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

/**
 * The connection indicator in the top bar: a link whose name starts with its visible text. That is the state word, with the
 * badge before it once the test network notice is closed (#541). The whole name is pinned either way.
 */
export function connection(page: Page, word: string) {
  const link = (badge: string | null) => page.getByRole('link', { name: connectionPattern(badge, word, TESTNET.label) });
  return link(null).or(link(COPY['network.testnet.badge']));
}

export async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}
