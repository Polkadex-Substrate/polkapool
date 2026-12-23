// @vitest-environment happy-dom
// The look-only mainnet preview: the app opens, connects and links a wallet, says trading is not open, and offers
// nothing to approve on any page.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { App, appRoutes } from '../../src/App.tsx';
import { MAINNET } from '../../src/config/networks.ts';
import { computeCapabilities } from '../../src/chain/capabilities.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const NOTICE = 'Mainnet preview. Swaps, the pool and moves are not open yet.';
const build = { version: 'test', commit: 'abc', network: 'polkadex' };
const caps = computeCapabilities({ specVersion: 394, txSections: new Set(['assetConversion', 'utility', 'hyperFungibleToken']), querySections: new Set(['assets', 'poolAssets', 'ismp']), runtimeApis: new Set(['assetConversionApi']) }, MAINNET, 'ok');

function mount(path = '/', lookOnly = true) {
  const f = fakeSession(), signPayload = vi.fn(), signRaw = vi.fn();
  const session = { ...f.session, network: MAINNET, endpoint: () => 'wss://rpc.polkadex.ee', capabilities: () => caps, selfCheck: async () => ['USDT not configured'], reserves: async () => 'none' as const, bridge: undefined };
  const connect = vi.fn(async () => session as never);
  const win = { injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: { signPayload, signRaw }, accounts: { get: async () => [{ address: ALICE, name: 'Alice' }] } }) } } };
  const props = { net: MAINNET, build, pathGateway: false, configOk: false, lookOnly,
    factories: { connect, loadHash: async () => hash, win, storage: memoryStorage(), ...manualTimers(), now: () => 1000, random: () => 0.5, randomId: () => 'abcd1234', loadStatus: async () => { throw new Error('404'); } } };
  const router = createMemoryRouter(appRoutes(props as never), { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return { f, connect, signPayload, signRaw, props };
}
const settle = async (f: ReturnType<typeof fakeSession>) => { await act(async () => { await flush(); }); await act(async () => { f.emitHead(10); await flush(); }); };

describe('the look-only mainnet preview', () => {
  test('App opens in look-only mode with an unfinished config, and stays blocked without it', async () => {
    const { props } = mount();
    cleanup();
    const open = render(<App {...(props as never as Parameters<typeof App>[0])} framed={false} />);
    await waitFor(() => expect(open.container.textContent).toContain(NOTICE));
    cleanup();
    const { lookOnly: _off, ...rest } = props as never as Parameters<typeof App>[0] & { lookOnly?: boolean };
    expect(render(<App {...rest} framed={false} />).container.textContent).toBe(COPY['shell.configBlocked']);
  });
  test('it connects to mainnet; an unfinished config without it never dials', async () => {
    const on = mount(); await settle(on.f);
    expect(on.connect).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(COPY['network.connection.connected'])).not.toBeNull();
    cleanup();
    const off = mount('/', false); await settle(off.f);
    expect(off.connect).not.toHaveBeenCalled();
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
  test.each(['/', '/pool', '/activity', '/status', '/help', '/feedback'])('%s opens, keeps the notice and asks for no approval', async (path) => {
    const m = mount(path); await settle(m.f);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeTruthy());
    await settle(m.f);
    expect(screen.queryByText(NOTICE)).not.toBeNull();
    // The notice cannot be closed: the page must never look open.
    expect(screen.queryByRole('button', { name: t('shell.dismissNotice') })).toBeNull();
    // The page itself has arrived, not its loading card.
    await waitFor(() => expect(document.querySelector('#main-content')!.textContent).not.toMatch(/Loading/), { timeout: 8000 });
    const cta = [...document.querySelectorAll<HTMLButtonElement>('#main-content .btn-cta')];
    if (path === '/' || path === '/pool') { expect(cta).toHaveLength(1); expect(cta[0]!.disabled, cta[0]!.textContent ?? '').toBe(true); }
    expect(document.body.textContent).not.toContain(COPY['shell.configBlocked']);
    expect(m.f.sent).toEqual([]);
    expect(m.signPayload).not.toHaveBeenCalled();
  });
  test('a wallet links and shows its PDEX; swap and pool stay shut with an amount typed', async () => {
    const user = userEvent.setup();
    const m = mount(); await settle(m.f);
    await user.click(screen.getAllByRole('button', { name: COPY['wallet.connectWallet'] })[0]!);
    await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await settle(m.f);
    expect(m.connect).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toMatch(/In your wallet: 1,000\sPDEX/);
    for (const box of screen.queryAllByRole('textbox')) { if (!(box as HTMLInputElement).disabled) await user.type(box, '1'); }
    await settle(m.f);
    // The step that would lead to an approval is there, and shut.
    const act1 = [...document.querySelectorAll<HTMLButtonElement>('#main-content .btn-cta')];
    expect(act1.map((b) => [b.textContent, b.disabled])).toEqual([['Review swap', true]]);
    // It says why in plain words, not that the app is broken.
    expect(document.body.textContent).toContain('Not open yet. This preview only shows mainnet.');
    expect(document.body.textContent).not.toContain(COPY['shell.configBlocked']);
    expect(m.f.sent).toEqual([]);
    expect(m.signPayload).not.toHaveBeenCalled();
    expect(m.signRaw).not.toHaveBeenCalled();
  });
});
