// @vitest-environment happy-dom
// A rehearsal of e2e/flows.spec.ts without a browser: the REAL app (routes,
// controllers, chain session, @polkadot/api) mounted in happy-dom, connected
// to the stateful fake node, with the e2e wallet injected exactly as the
// Playwright init script injects it. The same accessible names and the same
// expectations as the spec, so a renamed button, a flow that stops halfway or
// a figure that no longer matches the chain fails here, in the normal test run,
// and not only on the first browser run. What it cannot show: layout, axe,
// real focus and real browser event timing (the spec covers those).
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoutes } from '../../src/App.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { amountText, shortAddress } from '../../src/features/swap/format.ts';
import { sharesOf } from '../../src/features/pool/view.ts';
import { browserFactories } from '../../src/ui/factories.ts';
import { generateKeyPair } from '../../scripts/release/lib/status.ts';
import { loadFixture } from '../../e2e/support/fakeChain.ts';
import * as ref from '../../e2e/support/amm.ts';
import { atLeast, atMost } from '../../e2e/support/protection.ts';
import { defaultSeed, ED, FakeNode, FEE, PDEX_UNIT, type Included } from '../../e2e/support/fakeNode.ts';
import { statusResponse } from '../../e2e/support/status.ts';
import { sharedFloor } from '../helpers/floorStore.ts';
import { fieldText, units } from '../../e2e/support/text.ts';
import { e2eWallet, E2E_ACCOUNT_NAME, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from '../../e2e/support/wallet.ts';
import { figure, plain } from '../helpers/nb.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = loadFixture(REPO);
const pairs = [generateKeyPair(null), generateKeyPair(null), generateKeyPair(null)];
const NET = { ...TESTNET, status: { ...TESTNET.status, publicKeys: pairs.map((p) => p.publicKey) as unknown as readonly [`0x${string}`, `0x${string}`, `0x${string}`] } };
const pdex = (v: bigint, round: 'down' | 'up' = 'down') => plain(amountText(NET, v, 'PDEX', round));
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
  // Heads every 3 s, a realistic pace for the whole journey. Heads landing during confirm are the subject of headsDuringConfirmDom.test.tsx.
  node = new FakeNode(FIX, { seed: defaultSeed(wallet.publicKey), blockTimeMs: 3000, inclusionDelayMs: 30, finalityDelayMs: 30 });
  (window as unknown as Record<string, unknown>)[SIGN_BRIDGE] = async (p: never) => wallet.signPayload(p);
  injectWallet({ address: wallet.address, name: E2E_ACCOUNT_NAME, bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
}, 60_000);
afterAll(() => { cleanup(); node?.stop(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const last = (): Included => node.included.at(-1)!;
const data = (inc: Included, method: string) => inc.events.find((e) => e.method === method)!.data;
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

test('the flows of the e2e spec, step by step, on the real app and the fake node', async () => {
  const errors = vi.spyOn(console, 'error');
  const user = userEvent.setup();
  const f = browserFactories();
  const signedAtS = Math.floor(Date.now() / 1000); // one signed file for the run, as the e2e status host serves it
  const routes = appRoutes({
    net: NET, build: { version: 'e2e', commit: 'rehearsal', network: NET.id }, pathGateway: false, configOk: true,
    factories: { ...f, statusFloor: sharedFloor().store, loadStatus: async () => JSON.parse((statusResponse('valid', pairs.map((p) => p.pem), NET.id, signedAtS) as { text: string }).text) },
  });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
  const nav = () => screen.getByRole('navigation', { name: COPY['nav.main'] });

  // connect
  // The indicator's spoken name ends "<state>. ... View connection details." (its exact wording is the shell's, not this test's).
  const connected = `${COPY['network.connection.connected']}.`;
  const details = COPY['network.connection.details'];
  const tail = details.slice(details.lastIndexOf('}') + 1);
  await screen.findByRole('link', { name: (n: string) => n.includes(connected) && n.endsWith(tail) }, T);
  await user.click(await enabled(COPY['wallet.connectWallet'], screen.getByRole('banner')));
  await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }, T));
  await within(screen.getByRole('banner')).findByText(shortAddress(wallet.address), {}, T);
  const modes = screen.getByRole('group', { name: COPY['move.mode'] });
  expect((within(modes).getByRole('button', { name: COPY['move.across'] }) as HTMLButtonElement).disabled).toBe(false);
  expect(within(modes).queryByText(COPY['move.upgradeNote'])).toBeNull();
  expect(within(modes).getByRole('button', { name: COPY['move.local'] }).getAttribute('aria-pressed')).toBe('true');
  let a = node.account(wallet.publicKey);
  await screen.findByText(figure(t('swap.balance', { amount: pdex(a.free) })), {}, T);
  await screen.findByText(figure(t('swap.balance', { amount: usdt(a.usdt) })), {}, T);

  // swap exact in
  let [rP, rU] = node.reserves()!;
  const out = must(ref.amountOut(10n * PDEX_UNIT, rP, rU));
  await user.type(box(`${COPY['swap.pay']} PDEX`), '10');
  await valueOf(`${COPY['swap.receive']} tUSDT`, fieldText(out, 6, 'down'));
  let dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  within(dialog).getByText(figure(usdt(atLeast(out, BPS))));
  await user.click(await enabled(COPY['swap.confirm'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.swapExactTokensForTokens', ok: true, args: { amountIn: 10n * PDEX_UNIT, amountOutMin: atLeast(out, BPS) } });
  screen.getByText(figure(t('swap.result.received', { amount: usdt(out) })));
  screen.getByText(figure(t('swap.result.paid', { amount: pdex(10n * PDEX_UNIT, 'up') })));
  await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));
  const afterIn = node.account(wallet.publicKey);
  expect(afterIn).toMatchObject({ free: a.free - 10n * PDEX_UNIT - FEE, usdt: a.usdt + out });
  await screen.findByText(figure(t('swap.balance', { amount: pdex(afterIn.free) })), {}, T);

  // Activity lists it with the amounts from the event
  await user.click(within(nav()).getByRole('link', { name: COPY['nav.activity'] }));
  const item = (await screen.findByText(t('activity.swapLine', { from: 'PDEX', to: 'tUSDT' }), {}, T)).closest('li')!;
  await within(item).findByText(t('activity.actual', { paid: pdex(10n * PDEX_UNIT, 'up'), received: usdt(out) }), { exact: true }, T);
  within(item).getByText(COPY['tx.done'], { exact: true });
  // the Move chunk landed on Activity: no loading or failure line (review H1); an empty history renders no region
  await waitFor(() => expect(screen.queryByText(COPY['activity.movesLoading'])).toBeNull(), T);
  expect(screen.queryByText(COPY['activity.movesLoading'])).toBeNull();
  expect(screen.queryByText(COPY['activity.movesLoadFailed'])).toBeNull();

  // swap exact out, tUSDT to 4 PDEX
  await user.click(within(nav()).getByRole('link', { name: COPY['nav.swap'] }));
  await user.click(await screen.findByRole('button', { name: COPY['swap.flip'] }, T));
  a = node.account(wallet.publicKey);
  [rP, rU] = node.reserves()!;
  const inNeeded = must(ref.amountIn(4n * PDEX_UNIT, rU, rP));
  await user.type(box(`${COPY['swap.receive']} PDEX`), '4');
  await valueOf(`${COPY['swap.pay']} tUSDT`, fieldText(inNeeded, 6, 'up'));
  dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  within(dialog).getByText(figure(usdt(atMost(inNeeded, BPS), 'up')));
  await user.click(await enabled(COPY['swap.confirm'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.swapTokensForExactTokens', ok: true, args: { path: ['USDT', 'PDEX'], amountOut: 4n * PDEX_UNIT, amountInMax: atMost(inNeeded, BPS) } });
  screen.getByText(figure(t('swap.result.paid', { amount: usdt(inNeeded, 'up') })));
  await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));
  expect(node.account(wallet.publicKey)).toMatchObject({ free: a.free + 4n * PDEX_UNIT - FEE, usdt: a.usdt - inNeeded });

  // price protection (flip back to PDEX first)
  await user.click(screen.getByRole('button', { name: COPY['swap.flip'] }));
  a = node.account(wallet.publicKey);
  await user.type(box(`${COPY['swap.pay']} PDEX`), '10');
  await waitFor(() => expect(box(`${COPY['swap.receive']} tUSDT`).value).not.toBe(''), T);
  dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  node.armFrontRun('PDEX', 50_000n * PDEX_UNIT);
  await user.click(await enabled(COPY['swap.confirm'], dialog));
  await screen.findByText(COPY['err.priceMoved.main'], { exact: true }, T);
  screen.getByText(figure(`${COPY['err.priceMoved.second'].split('{fee}')[0]}${pdex(FEE, 'up')}.`, false));
  expect(last()).toMatchObject({ ok: false, error: 'assetConversion.ProvidedMinimumNotSufficientForSwap' });
  expect(node.account(wallet.publicKey)).toEqual({ ...a, free: a.free - FEE, nonce: a.nonce + 1 });
  await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));
  await screen.findByText(figure(t('swap.balance', { amount: pdex(a.free - FEE) })), {}, T);

  // pool: a deposit whose price moves past the protection is refused by the chain on the app's minimum
  await user.click(within(nav()).getByRole('link', { name: COPY['nav.pool'] }));
  const position = await screen.findByRole('region', { name: COPY['pool.position.title'] }, T);
  a = node.account(wallet.publicKey);
  await within(position).findByText(sharesOf(a.lp), { exact: true }, T);
  const pdexIn = PDEX_UNIT / 10n;
  [rP, rU] = node.reserves()!;
  await user.type(box(`${COPY['pool.add.label']} PDEX`), '0.1');
  await valueOf(`${COPY['pool.add.label']} tUSDT`, fieldText(must(ref.quote(pdexIn, rP, rU)), 6, 'up'));
  dialog = await openReview(user, COPY['pool.cta.reviewAdd'], COPY['pool.review.addTitle']);
  node.armFrontRun('PDEX', 50_000n * PDEX_UNIT);
  await user.click(await enabled(COPY['pool.confirmAdd'], dialog));
  await screen.findByText(COPY['err.addPriceMoved.main'], { exact: true }, T);
  const refused = last();
  const refusedLinked = must(ref.quote(pdexIn, rP, rU));
  const planned = must(ref.addLiquidity({ desired1: pdexIn, desired2: refusedLinked, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply: node.lpSupply(), minBalance1: ED, minBalance2: 1n }));
  expect(refused).toMatchObject({ call: 'assetConversion.addLiquidity', ok: false, error: 'assetConversion.AssetTwoDepositDidNotMeetMinimum', fee: FEE,
    args: { amount1Min: atLeast(planned.amount1, BPS), amount2Min: atLeast(planned.amount2, BPS) } });
  expect(node.account(wallet.publicKey)).toEqual({ ...a, free: a.free - FEE, nonce: a.nonce + 1 });
  await user.click(screen.getByRole('button', { name: COPY['pool.again'] }));

  // pool: add
  a = node.account(wallet.publicKey);
  [rP, rU] = node.reserves()!;
  const supply = node.lpSupply();
  const linked = must(ref.quote(pdexIn, rP, rU));
  await user.clear(box(`${COPY['pool.add.label']} PDEX`));
  await user.type(box(`${COPY['pool.add.label']} PDEX`), '0.1');
  await valueOf(`${COPY['pool.add.label']} tUSDT`, fieldText(linked, 6, 'up'));
  dialog = await openReview(user, COPY['pool.cta.reviewAdd'], COPY['pool.review.addTitle']);
  await user.click(await enabled(COPY['pool.confirmAdd'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  const added = last();
  // The minimums are computed here from the reference maths and the configured protection, not read back from the call (review M1).
  const plannedAdd = must(ref.addLiquidity({ desired1: pdexIn, desired2: linked, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }));
  const min1 = atLeast(plannedAdd.amount1, BPS), min2 = atLeast(plannedAdd.amount2, BPS);
  expect(added).toMatchObject({ call: 'assetConversion.addLiquidity', ok: true, args: { amount1Desired: pdexIn, amount2Desired: linked, amount1Min: min1, amount2Min: min2 } });
  const exp = must(ref.addLiquidity({ desired1: pdexIn, desired2: linked, min1, min2, reserve1: rP, reserve2: rU, supply, minBalance1: ED, minBalance2: 1n }));
  expect(data(added, 'LiquidityAdded')).toMatchObject({ amount1Provided: exp.amount1, amount2Provided: exp.amount2, lpTokenMinted: exp.minted });
  screen.getByText(t('pool.result.sharesReceived', { shares: sharesOf(exp.minted) }), { exact: true });
  await user.click(screen.getByRole('button', { name: COPY['pool.again'] }));
  await within(screen.getByRole('region', { name: COPY['pool.position.title'] })).findByText(sharesOf(a.lp + exp.minted), { exact: true }, T);

  // pool: remove half
  a = node.account(wallet.publicKey);
  [rP, rU] = node.reserves()!;
  const back = must(ref.removeLiquidity({ burn: a.lp / 2n, min1: 0n, min2: 0n, reserve1: rP, reserve2: rU, supply: node.lpSupply(), minBalance1: ED, minBalance2: 1n }));
  await user.click(screen.getByRole('radio', { name: COPY['pool.tab.remove'] }));
  await user.click(await screen.findByRole('radio', { name: t('pool.remove.percentOf', { x: '50' }) }, T));
  dialog = await openReview(user, COPY['pool.cta.reviewRemove'], COPY['pool.review.removeTitle']);
  await user.click(await enabled(COPY['pool.confirmRemove'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ call: 'assetConversion.removeLiquidity', ok: true,
    args: { lpTokenBurn: a.lp / 2n, amount1MinReceive: atLeast(back.amount1, BPS), amount2MinReceive: atLeast(back.amount2, BPS) } });
  expect(data(last(), 'LiquidityRemoved')).toMatchObject({ amount1: back.amount1, amount2: back.amount2 });
  screen.getByText(t('pool.result.sharesReturned', { shares: sharesOf(a.lp / 2n) }), { exact: true });
  await user.click(screen.getByRole('button', { name: COPY['pool.again'] }));
  await within(screen.getByRole('region', { name: COPY['pool.position.title'] })).findByText(sharesOf(a.lp - a.lp / 2n), { exact: true }, T);

  // keep-alive Max, last: it spends almost all the PDEX
  await user.click(within(nav()).getByRole('link', { name: COPY['nav.swap'] }));
  a = node.account(wallet.publicKey);
  await user.click(await enabled(COPY['swap.max']));
  await waitFor(() => expect(box(`${COPY['swap.pay']} PDEX`).value).not.toBe(''), T);
  const max = units(box(`${COPY['swap.pay']} PDEX`).value, 12);
  expect(a.free - max - FEE).toBeGreaterThanOrEqual(ED);
  expect(max).toBeGreaterThan(a.free - ED - 2n * FEE);
  dialog = await openReview(user, COPY['swap.review'], COPY['swap.reviewTitle']);
  await user.click(await enabled(COPY['swap.confirm'], dialog));
  await screen.findByText(COPY['tx.done'], { exact: true }, T);
  expect(last()).toMatchObject({ ok: true, args: { amountIn: max, keepAlive: true } });
  expect(node.account(wallet.publicKey).free).toBe(a.free - max - FEE);
  await user.click(screen.getByRole('button', { name: COPY['swap.again'] }));

  expect(node.unknownCalls).toEqual([]);
  expect(wallet.signed).toHaveLength(7);
  // The browser run fails on any console error (start-up spec); the same calls log none here.
  expect(errors.mock.calls.map((c) => c.map(String).join(' '))).toEqual([]);
  await act(async () => { cleanup(); });
}, 120_000);

test('the field helpers read back what they write', () => {
  expect(units('998.979999', 12)).toBe(998_979_999_000_000n);
  expect(units('4', 12)).toBe(4n * PDEX_UNIT);
  expect(() => units('1,5', 6)).toThrow(/not an amount/);
  expect(() => units('0.1234567', 6)).toThrow(/at most 6 decimals/);
  expect(fieldText(1_234_567_891n, 6, 'down')).toBe('1234.567891');
  expect(fieldText(1_234_567_891_234n, 12, 'up')).toBe('1.234568');
});
