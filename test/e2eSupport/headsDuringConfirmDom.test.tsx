// @vitest-environment happy-dom
// The fast-head stress for confirm (DECISIONS 132): the REAL app, the real
// @polkadot/api and the stateful fake node, as in flowsDom.test.tsx, but while
// a review is being confirmed the node produces a new block in answer to the
// first read made on each block. So every read the app makes at confirm is
// overtaken by a new head before its answer arrives: heads faster than reads,
// as on a slow runner with fast blocks. The app used to re-read up to three
// times and then close the review with no word (CI, 3 of 5 runs under one
// pinned CPU). Now it reads at the block pinned when Confirm was pressed, so
// the reviewed swap and the reviewed deposit are each signed once, with the
// reviewed limits. Should a read ever fail instead, the review stays open and
// says so (controller tests); it must never just vanish.
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { shortAddress } from '../../src/features/swap/format.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import * as ref from '../../e2e/support/amm.ts';
import { atLeast } from '../../e2e/support/protection.ts';
import { defaultSeed, ED, FakeNode, PDEX_UNIT, type Included } from '../../e2e/support/fakeNode.ts';
import { statusResponse } from '../../e2e/support/status.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import { e2eWallet, E2E_ACCOUNT_NAME, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
const NET = { ...TESTNET, status: { ...TESTNET.status, publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };
const must = <T,>(r: ref.Res<T>): T => { if (!r.ok) throw new Error(r.e); return r.v; };
const T = { timeout: 15_000 };
const BPS = NET.limits.protectionDefaultBps;
const READS = new Set(['state_call', 'state_queryStorageAt', 'state_getStorage']);

let node: FakeNode;
let wallet: E2eWallet;
/**
 * While on: the first read made on each block makes the node produce the next
 * one before answering. It ends when the signed change is submitted (the
 * signing payload names a recent block, and a storm past the mortality window
 * would make the node refuse it), and after at most 40 blocks.
 */
const STORM_MAX = 40;
const storm = { on: false, from: -1, ticks: 0 };
class NodeSocket {
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = 0;
  private served = node.connect((m) => setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: m }); }, 0));
  constructor() { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  close() { this.readyState = 3; this.served.close(); queueMicrotask(() => this.onclose?.({ code: 1000, reason: '' })); }
  send(body: string) {
    const { method } = JSON.parse(body) as { method: string };
    if (method.startsWith('author_submit')) storm.on = false;
    if (storm.on && READS.has(method) && node.best().number !== storm.from && storm.ticks < STORM_MAX) {
      storm.from = node.best().number;
      storm.ticks++;
      node.tick(); // the new head goes out before this read's answer
    }
    this.served.message(body);
  }
}

beforeAll(async () => {
  // connect() imports the client and the chain session as real chunks (DECISIONS
  // 137). Load both here so the app's import() resolves from the module cache
  // and the first cold transform never lands inside a test's wait.
  await Promise.all([import('../../src/chain/client.ts'), import('../../src/chain/swapSession.ts')]);
  vi.stubEnv('DEV', false);
  vi.stubGlobal('WebSocket', NodeSocket);
  wallet = await e2eWallet(FIX);
  // Realistic heads (every 3 s) outside the storm.
  node = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 3000, inclusionDelayMs: 30, finalityDelayMs: 30 });
  (window as unknown as Record<string, unknown>)[SIGN_BRIDGE] = async (p: never) => wallet.signPayload(p);
  injectWallet({ address: wallet.address, name: E2E_ACCOUNT_NAME, bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
}, 60_000);
afterAll(() => { cleanup(); node?.stop(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const last = (): Included => node.included.at(-1)!;
const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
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
/** Presses Confirm with the storm on, waits until the change is done, and returns how many storm heads landed before it was sent. */
async function confirmInStorm(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, name: string): Promise<number> {
  const signed = wallet.signed.length;
  const button = await enabled(name, dialog);
  storm.ticks = 0;
  storm.on = true;
  try {
    await user.click(button);
    await screen.findByText(COPY['tx.done'], { exact: true }, T);
  } finally { storm.on = false; }
  expect(wallet.signed).toHaveLength(signed + 1); // signed once
  return storm.ticks;
}

test('heads landing on every read during confirm: the reviewed swap and deposit are each signed once, with the reviewed limits', async () => {
  const user = userEvent.setup();
  const f = browserFactories();
  const signedAtS = Math.floor(Date.now() / 1000);
  const routes = appRoutes({
    net: NET, build: { version: 'e2e', commit: 'stress', network: NET.id }, pathGateway: false, configOk: true,
    factories: { ...f, statusFloor: sharedFloor().store, loadStatus: async () => JSON.parse((statusResponse('valid', pairs.map((p) => p.pem), NET.id, signedAtS) as { text: string }).text) },
  });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
  const nav = () => screen.getByRole('navigation', { name: COPY['nav.main'] });
  await screen.findByRole('textbox', { name: `${COPY['swap.pay']} PDEX` }, T); // the session has loaded and connected
  await user.click(await enabled(COPY['wallet.connectWallet'], screen.getByRole('banner')));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }, T));
  await within(screen.getByRole('banner')).findByText(shortAddress(wallet.address), {}, T);

  // swap exact in
  let [rP, rU] = node.reserves()!;
  const out = must(ref.amountOut(10n * PDEX_UNIT, rP, rU));
  await user.type(box(`${COPY['swap.pay']} PDEX`), '10');
  await waitFor(() => expect(box(`${COPY['swap.receive']} tUSDT`).value).not.toBe(''), T);
  let dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  expect(await confirmInStorm(user, dialog, COPY['swap.confirm'])).toBeGreaterThanOrEqual(3);
  expect(last()).toMatchObject({ call: 'assetConversion.swapExactTokensForTokens', ok: true, args: { amountIn: 10n * PDEX_UNIT, amountOutMin: atLeast(out, BPS) } });
  await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));

  // pool deposit
  await user.click(within(nav()).getByRole('link', { name: COPY['nav.pool'] }));
  await screen.findByRole('region', { name: COPY['pool.position.title'] }, T);
  [rP, rU] = node.reserves()!;
  const pdexIn = PDEX_UNIT / 10n;
  const supply = node.lpSupply();
  await user.type(box(`${COPY['pool.add.label']} PDEX`), '0.1');
  await waitFor(() => expect(box(`${COPY['pool.add.label']} tUSDT`).value).not.toBe(''), T);
  const linked = must(ref.quote(pdexIn, rP, rU));
  dialog = await openReview(user, COPY['pool.cta.reviewAdd'], COPY['pool.review.addTitle']);
  expect(await confirmInStorm(user, dialog, COPY['pool.confirmAdd'])).toBeGreaterThanOrEqual(3);
  const planned = must(ref.addLiquidity({ desired1: pdexIn, desired2: linked, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }));
  expect(last()).toMatchObject({ call: 'assetConversion.addLiquidity', ok: true,
    args: { amount1Desired: pdexIn, amount2Desired: linked, amount1Min: atLeast(planned.amount1, BPS), amount2Min: atLeast(planned.amount2, BPS) } });

  expect(node.unknownCalls).toEqual([]);
  await act(async () => { cleanup(); });
}, 120_000);
