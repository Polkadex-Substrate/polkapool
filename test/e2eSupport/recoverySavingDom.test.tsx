// @vitest-environment happy-dom
// Rehearse the browser recovery scenario through the real client and the same
// fake node. Browser focus, clipboard, layout and axe still require Playwright.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { journeyKey } from '../../src/features/bridge/shared.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import { recoveryFixture } from '../../e2e/support/recoveryFixture.ts';
import { defaultSeed, FakeNode } from '../../e2e/support/fakeNode.ts';
import { statusResponse } from '../../e2e/support/status.ts';
import { e2eWallet, E2E_ACCOUNT_NAME, EXTENSION_KEY, injectWallet, SIGN_BRIDGE } from '../../e2e/support/wallet.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { sharedFloor } from '../helpers/floorStore.ts';

let node: FakeNode;
afterEach(() => { cleanup(); node?.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const fixture = recoveryFixture(loadFixture(join(dirname(fileURLToPath(import.meta.url)), '..', '..')));
const KEY = journeyKey(TESTNET.id), timeout = { timeout: 15_000 };

test.each(['swap', 'activity'] as const)('%s recovery saves a late hash through the browser fixture and reload still requires verification', async (destination) => {
  vi.stubEnv('DEV', false);
  const wallet = await e2eWallet(fixture), user = userEvent.setup(), storage = memoryStorage();
  node = new FakeNode(fixture, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 1500 });
  // The reference is saved only once a block of the window holds it with the swap's call and account (audit UI-2).
  const placed = node.placeForeign(wallet.address, false), HASH = placed.hash;
  class NodeSocket {
    onopen: (() => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readyState = 0;
    private served = node.connect((m) => queueMicrotask(() => { if (this.readyState === 1) this.onmessage?.({ data: m }); }));
    constructor() { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
    close() { this.readyState = 3; this.served.close(); queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
    send(body: string) { this.served.message(body); }
  }
  vi.stubGlobal('WebSocket', NodeSocket);
  vi.stubGlobal(SIGN_BRIDGE, async (p: never) => wallet.signPayload(p));
  injectWallet({ address: wallet.address, name: E2E_ACCOUNT_NAME, bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
  storage.setItem(KEY, JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'recovery1', account: wallet.address, from: 'PDEX', to: 'USDT', callHex: placed.callHex, hash: null, firstBlock: placed.block },
    form: { direction: 'out', asset: 'USDT', text: '1', recipient: '' } }));
  const set = storage.setItem.bind(storage), write = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => { if (key === KEY) throw new Error('quota'); set(key, value); });
  const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
  const net = { ...TESTNET, status: { ...TESTNET.status, publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };
  const factories = { ...browserFactories(), storage, statusFloor: sharedFloor().store, loadStatus: async () => JSON.parse((statusResponse('valid', pairs.map((p) => p.pem), net.id, Math.floor(Date.now() / 1000)) as { text: string }).text) };
  const mount = () => render(<RouterProvider router={createMemoryRouter(appRoutes({ net, build: { version: 'e2e', commit: 'rehearsal', network: net.id }, pathGateway: false, configOk: true, factories }), { initialEntries: ['/'] })} />);
  mount();
  const across = () => screen.getByRole('button', { name: COPY['move.across'] }) as HTMLButtonElement;
  await waitFor(() => expect(across().disabled).toBe(false), timeout);
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: COPY['wallet.connectWallet'] }));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }, timeout));
  await within(screen.getByRole('banner')).findByText(shortAddress(wallet.address), {}, timeout);
  await user.click(across()); await user.type(await screen.findByRole('textbox', { name: COPY['move.recoverHash'] }, timeout), HASH);
  await user.click(screen.getByRole('button', { name: COPY['move.recover'] }));
  await screen.findByText(COPY['move.recovery.warning'], {}, timeout);
  if (destination === 'activity') await user.click(within(screen.getByRole('navigation', { name: COPY['nav.main'] })).getByRole('link', { name: COPY['nav.activity'] }));
  const retry = () => screen.getByRole('button', { name: COPY['move.recovery.retry'] });
  await user.click(await screen.findByRole('button', { name: COPY['move.recovery.retry'] }, timeout));
  expect(screen.getByRole('status', { name: COPY['move.recovery.status'] }).textContent).toBe(COPY['move.recovery.failed']);
  expect(JSON.parse(storage.getItem(KEY)!).checkpoint.hash).toBeNull();
  write.mockRestore(); await user.click(retry()); expect(JSON.parse(storage.getItem(KEY)!).checkpoint.hash).toBe(HASH);
  expect(screen.getByRole('status', { name: COPY['move.recovery.status'] }).textContent).toBe(COPY['move.recovery.success']);
  cleanup(); mount(); await waitFor(() => expect(across().disabled).toBe(false), timeout);
  await within(screen.getByRole('banner')).findByText(shortAddress(wallet.address), {}, timeout);
  await user.click(across()); await screen.findByText(COPY['move.restoreSwap'], {}, timeout);
  expect((screen.getByRole('button', { name: 'Continue to move', exact: true }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: COPY['move.recovery.retry'] })).toBeNull();
  expect(wallet.signed).toHaveLength(0); expect(node.included).toHaveLength(0); expect(node.calls).not.toContain('author_submitAndWatchExtrinsic');
}, 30_000);
