// The UI shell renders (server-side, no DOM needed): frame, testnet banner and
// badge, the five routes, the not-found page, and the blocked screens.

import { beforeAll, describe, expect, test, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { App, appRoutes } from '../../src/App.tsx';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { validateNetwork } from '../../src/config/validate.ts';
import { COPY, t } from '../../src/copy/en.ts';

// The router's useLayoutEffect warns under server rendering; only that warning is muted.
beforeAll(() => {
  const orig = console.error;
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    if (String(a[0]).includes('useLayoutEffect does nothing on the server')) return;
    orig(...a);
  });
});

const build = { version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' };
const props = { net: TESTNET, build, pathGateway: false, configOk: true };

function at(path: string, p = props): string {
  const router = createMemoryRouter(appRoutes(p), { initialEntries: [path] });
  return renderToString(<RouterProvider router={router} />);
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');

describe('UI shell', () => {
  test('the faucet is reachable from the testnet swap and absent from mainnet', () => {
    const link = 'href="/faucet"';
    expect(at('/')).toContain(link);
    // The CEO's name for it everywhere in the app, as on its share card (DECISIONS 289).
    expect(at('/faucet')).toContain(esc(t('page.loading', { page: 'Get test tokens' })));
    expect(at('/faucet')).not.toContain('Testnet faucet');
    expect(at('/faucet', {...props, net: MAINNET})).toContain(esc(COPY['shell.notFound']));
    expect(at('/', {...props, net: MAINNET})).not.toContain(link);
  });
  test('testnet frame: banner, navigation, version', () => {
    const html = at('/');
    expect(html).toContain(COPY['network.testnet.banner']);
    expect(html).not.toContain('network-label'); // the notice says it; the label takes over once it is closed (#541)
    for (const k of ['nav.swap', 'nav.pool', 'nav.activity', 'nav.status', 'nav.help'] as const) expect(html).toContain(COPY[k]);
    expect(html).toContain('Version 0.1.0 (abc1234)');
    expect(html).toContain(COPY['conn.connecting']); // server render: no connection yet
  });
  test.each([
    ['/pool', 'nav.pool'], ['/activity', 'nav.activity'], ['/status', 'nav.status'], ['/help', 'nav.help'],
  ] as const)('%s renders a named loading state before browser effects fetch its page', (path, key) => {
    const html = at(path);
    expect(html).toContain(esc(t('page.loading', { page: COPY[key] })));
    expect(html).toContain('role="status"');
    expect(html).toContain('Version 0.1.0 (abc1234)');
  });
  test('an unknown route immediately renders its not-found page', () => {
    expect(at('/nowhere')).toContain(esc(COPY['shell.notFound']));
  });
  test('mainnet badge without the testnet banner; config problem and path gateway warnings', () => {
    const html = at('/', { ...props, net: MAINNET, configOk: false, pathGateway: true });
    expect(html).not.toContain(COPY['network.testnet.banner']);
    expect(html).toContain(COPY['network.mainnet.badge']);
    expect(html).toContain(COPY['shell.pathGateway']);
  });
  test('config validation failure: only the blocking screen renders, no swap or pool route', () => {
    const html = renderToString(<App {...props} net={MAINNET} configOk={false} framed={false} />);
    expect(html).toContain(esc(COPY['shell.configBlocked']));
    expect(html).toContain('role="alert"');
    for (const k of ['nav.swap', 'nav.pool', 'nav.activity', 'conn.connecting', 'pool.subtitle'] as const) {
      expect(html).not.toContain(esc(COPY[k]));
    }
  });
  test('the shipped mainnet config really fails validation, so its build shows the blocking screen', () => {
    expect(validateNetwork(MAINNET).ok).toBe(false);
    expect(validateNetwork(TESTNET).ok).toBe(true);
  });
  test('framed: only the blocked screen renders', () => {
    const html = renderToString(<App {...props} framed={true} />);
    expect(html).toContain(COPY['shell.framed']);
    expect(html).not.toContain(COPY['nav.swap']);
  });
});
