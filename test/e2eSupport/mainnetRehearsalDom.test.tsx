// @vitest-environment happy-dom
// The first mainnet test, rehearsed: the real app with the shipped mainnet settings on the fake node, before any real
// money moves. An approved wallet swaps and deposits within the limit, any other wallet is told at once that it
// cannot, and it can still take its funds out of the pool. The fake node serves the test network's genesis, USDT and
// pool, so those ids are replaced here; config.test.ts checks the real ones against the chain capture.
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoutes } from '../../src/App.tsx';
import { MAINNET, TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { validateNetwork } from '../../src/config/validate.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { amountText, shortAddress } from '../../src/features/swap/format.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import * as ref from '../../e2e/support/amm.ts';
import { atLeast } from '../../e2e/support/protection.ts';
import { defaultSeed, FakeNode, FEE, PDEX_UNIT, type Included } from '../../e2e/support/fakeNode.ts';
import { statusResponse } from '../../e2e/support/status.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import { fieldText } from '../../e2e/support/text.ts';
import { e2eWallet, E2E_ACCOUNT_NAME, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';
import { figure, plain } from '../helpers/nb.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
/** The shipped mainnet settings, with the ids the fake node serves, made-up status keys and trading switched on. */
const mainnet = (wallets: readonly string[]): Readonly<PolkadexNetworkConfig> => ({
  ...MAINNET, genesisHash: FIX.genesisHash as `0x${string}`,
  assets: { ...MAINNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'USDT' } }, pool: TESTNET.pool,
  status: { ...MAINNET.status, minSeq: 0, publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] },
  limits: { ...MAINNET.limits, singleSourceSwapCapUsdt: MAINNET.limits.singleSourceSwapCapUsdt ?? 10_000_000n },
  trial: { ...MAINNET.trial!, wallets }, features: { ...MAINNET.features, swap: true, pool: true },
});
const NET = mainnet([]);
const usdt = (v: bigint, round: 'down' | 'up' = 'down') => plain(amountText(NET, v, 'USDT', round));
const must = <T,>(r: ref.Res<T>): T => { if (!r.ok) throw new Error(r.e); return r.v; };
const T = { timeout: 15_000 };
/** The configured default price protection, read from the network config, not typed here (review M1). */
const BPS = NET.limits.protectionDefaultBps;

let node: FakeNode;
let wallet: E2eWallet;
class NodeSocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  private served = node.connect((m) => setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: m }); }, 0));
  constructor() { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; this.served.close(); queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) { this.served.message(body); }
}

beforeAll(async () => {
  vi.stubEnv('DEV', false); // the production status rule, as in the built app
  vi.stubGlobal('WebSocket', NodeSocket);
  wallet = await e2eWallet(FIX);
  node = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 3000, inclusionDelayMs: 30, finalityDelayMs: 30 });
  (window as unknown as Record<string, unknown>)[SIGN_BRIDGE] = async (p: never) => wallet.signPayload(p);
  injectWallet({ address: wallet.address, name: E2E_ACCOUNT_NAME, bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
}, 60_000);
// The saved wallet would reconnect by itself in the next test.
afterEach(() => { cleanup(); localStorage.clear(); });
afterAll(() => { cleanup(); node?.stop(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const last = (): Included => node.included.at(-1)!;
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const valueOf = async (name: string, want: string) => waitFor(() => expect(box(name).value).toBe(want), T);
/**
 * Presses a Review button and returns the review dialog. A head that lands
 * between seeing the button enabled and the click makes the figures one block
 * old ("Updating") and disables it for that moment, so the click can land on a
 * disabled button; press again once it is enabled (a slow runner showed this).
 */
async function openReview(user: ReturnType<typeof userEvent.setup>, cta: string, title: string): Promise<HTMLElement> {
  let dialog: HTMLElement | null = null;
  await waitFor(async () => {
    dialog = screen.queryByRole('dialog', { name: title });
    if (!dialog) {
      const b = screen.getByRole('button', { name: cta }) as HTMLButtonElement;
      if (!b.disabled) await user.click(b);
      dialog = screen.queryByRole('dialog', { name: title });
    }
    expect(dialog).not.toBeNull();
  }, T);
  return dialog!;
}
async function enabled(name: string, scope: HTMLElement = document.body): Promise<HTMLElement> {
  let b!: HTMLElement;
  await waitFor(() => { b = within(scope).getByRole('button', { name }); expect((b as HTMLButtonElement).disabled).toBe(false); }, T);
  return b;
}

const BANNER = 'Limited test on mainnet. Only approved wallets can swap or add to the pool, up to 10 USDT a swap.';
/** Words of the test network; none may reach a mainnet page. */
const TEST_WORDS = /tUSDT|[Tt]estnet|Sepolia|[Ff]aucet|test PDEX/;
const nav = () => screen.getByRole('navigation', { name: COPY['nav.main'] });
const page = async (user: ReturnType<typeof userEvent.setup>, name: 'nav.swap' | 'nav.pool' | 'nav.activity' | 'nav.status' | 'nav.help') => {
  await user.click(within(nav()).getByRole('link', { name: COPY[name] }));
  await waitFor(() => expect(document.querySelector('#main-content')!.textContent).not.toMatch(/Loading/), T);
};

/** One signed file for both runs: the browser refuses another file with the same sequence. */
const signedAtS = Math.floor(Date.now() / 1000);
const text = (statusResponse('valid', pairs.map((p) => p.pem), MAINNET.id, signedAtS) as { text: string }).text;
async function open(net: Readonly<PolkadexNetworkConfig>) {
  const user = userEvent.setup();
  const routes = appRoutes({
    net, build: { version: 'e2e', commit: 'rehearsal', network: net.id }, pathGateway: false, configOk: validateNetwork(net).ok,
    factories: { ...browserFactories(), statusFloor: sharedFloor().store, loadStatus: async () => JSON.parse(text) },
  });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
  await user.click(await enabled(COPY['wallet.connectWallet'], screen.getByRole('banner')));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }, T));
  await within(screen.getByRole('banner')).findByText(shortAddress(wallet.address), {}, T);
  return user;
}

test('the settings are complete once the missing values are in', () => {
  expect(validateNetwork(NET)).toEqual({ ok: true, problems: [] });
});

test('an approved wallet swaps and deposits, the limit holds, and every page says that this is a test', async () => {
  const user = await open(mainnet([wallet.address]));
  const start = wallet.signed.length;
  for (const name of ['nav.pool', 'nav.activity', 'nav.status', 'nav.help', 'nav.swap'] as const) {
    await page(user, name);
    expect(screen.getByText(BANNER).closest('[role="note"]')!.querySelector('button')).toBeNull(); // It cannot be closed.
    expect(document.body.textContent, name).not.toMatch(TEST_WORDS);
  }

  // About 17 USDT: over the limit.
  await user.type(box(`${COPY['swap.pay']} PDEX`), '100');
  await screen.findByText('During this test each swap is limited to 10 USDT, with price protection counted.', {}, T);
  expect((screen.getByRole('button', { name: COPY['swap.review'] }) as HTMLButtonElement).disabled).toBe(true);

  // Within it.
  const a = node.account(wallet.publicKey), [rP, rU] = node.reserves()!;
  const out = must(ref.amountOut(10n * PDEX_UNIT, rP, rU));
  await user.clear(box(`${COPY['swap.pay']} PDEX`));
  await user.type(box(`${COPY['swap.pay']} PDEX`), '10');
  await valueOf(`${COPY['swap.receive']} USDT`, fieldText(out, 6, 'down'));
  let dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  within(dialog).getByText(figure(usdt(atLeast(out, BPS))));
  await user.click(await enabled(COPY['swap.confirm'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.swapExactTokensForTokens', ok: true, args: { amountIn: 10n * PDEX_UNIT, amountOutMin: atLeast(out, BPS) } });
  expect(node.account(wallet.publicKey)).toMatchObject({ free: a.free - 10n * PDEX_UNIT - FEE, usdt: a.usdt + out });

  await page(user, 'nav.pool');
  await user.type(box(`${COPY['pool.add.label']} PDEX`), '100');
  dialog = await openReview(user, COPY['pool.cta.reviewAdd'], COPY['pool.review.addTitle']);
  await user.click(await enabled(COPY['pool.confirmAdd'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.addLiquidity', ok: true }); // The swap limit is not for deposits.
  expect(wallet.signed).toHaveLength(start + 2);
}, 120_000);

test('any other wallet is told before it types an amount, and can still take its funds out', async () => {
  const user = await open(NET);
  const start = wallet.signed.length;
  const REFUSED = 'Only approved wallets can trade for now.';
  await screen.findByText(REFUSED, {}, T);
  await user.type(box(`${COPY['swap.pay']} PDEX`), '1');
  await waitFor(() => expect(box(`${COPY['swap.receive']} USDT`).value).not.toBe(''), T);
  expect((screen.getByRole('button', { name: COPY['swap.review'] }) as HTMLButtonElement).disabled).toBe(true);

  await page(user, 'nav.pool');
  await screen.findByText(REFUSED, {}, T);
  const a = node.account(wallet.publicKey);
  await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
  await user.click(await screen.findByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }, T));
  const dialog = await openReview(user, COPY['pool.cta.reviewRemove'], COPY['pool.review.removeTitle']);
  await user.click(await enabled(COPY['pool.confirmRemove'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.removeLiquidity', ok: true, args: { lpTokenBurn: a.lp / 2n } });
  expect(wallet.signed).toHaveLength(start + 1);
  expect(node.unknownCalls).toEqual([]);
}, 120_000);
