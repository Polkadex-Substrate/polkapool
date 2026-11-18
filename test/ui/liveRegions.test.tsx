// @vitest-environment happy-dom
// UI-5: one announcer per move card, and the generic guard that no live region on any screen holds
// a heading, link, button, field, summary, tabindex element or another live region.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { pageLoaders } from '../../src/ui/pageLoaders.ts';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ALICE, BOB, CONTRACT, ETH } from '../helpers/moveSetup.ts';
import { liveRegionBreaches } from '../helpers/liveRegions.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const move = (id: string, hash: string, state: string, created: number) => ({
  id, network: TESTNET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient: ETH },
  sender: ALICE, recipient: ETH, amount: '1000000', received: '999900',
  route: { asset: 'USDT', assetId: '777001', contract: CONTRACT, localDecimals: 6, evmDecimals: 6, tokenFee: '100', collector: BOB, spec: 394 },
  created, firstBlock: 10, hash, commitment: null, callHex: '0x4800', approval: false, evmTx: null, state, sell: null,
});
const HASH2 = `0x${'cd'.repeat(32)}`;
function storageWithMoves() {
  const storage = memoryStorage();
  storage.setItem('polkapool:v2:polkadex-testnet:moves', JSON.stringify([move('record2', HASH2, 'delivery', 2000), move('record1', TX_HASH, 'source', 1000)]));
  return storage;
}
async function go(m: ReturnType<typeof mountApp>, path: string) {
  await act(async () => { await m.router.navigate(path); await flush(); });
  await settle(m);
}

test('the guard itself fails on a planted breach and names both elements', () => {
  const { container } = render(<div role="status"><h2>Title</h2><a href="/x">link</a><p role="alert">inner</p><button>b</button><span tabIndex={-1}>t</span></div>);
  const breaches = liveRegionBreaches(container);
  expect(breaches).toHaveLength(5);
  expect(breaches[0]).toBe('<div> contains <h2>');
  expect(breaches.join('\n')).toContain('contains <p>'); expect(breaches.join('\n')).toContain('contains <button>');
});
test('the guard passes a text-only region and a region whose siblings hold controls', () => {
  const { container } = render(<div><p role="status" aria-live="polite">Done</p><button>b</button><p aria-live="off"><button>off</button></p></div>);
  expect(liveRegionBreaches(container)).toEqual([]);
});

test('no live region holds anything but text on any screen, including the approvals strip and the deferred loading card', async () => {
  const m = mountApp({ storage: storageWithMoves(), capabilities: { signing: { ok: false, reason: 'runtime.approvalsUnavailable' } } }); await settle(m);
  expect(document.querySelector(`[aria-label="${t('runtime.approvals')}"]`)).not.toBeNull();
  expect(liveRegionBreaches(document.body)).toEqual([]);
  for (const path of ['/pool', '/activity', '/status', '/help', '/nope', '/']) { await go(m, path); expect(liveRegionBreaches(document.body), path).toEqual([]); }
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.across') }));
  await screen.findByRole('heading', { name: t('move.progressTitle') });
  expect(liveRegionBreaches(document.body)).toEqual([]);
});

test('the deferred page loading card holds only text in its live region', async () => {
  vi.spyOn(pageLoaders, 'status').mockImplementation(() => new Promise(() => {}));
  const m = mountApp(); await settle(m); await go(m, '/status');
  expect(screen.getByRole('heading', { level: 1, name: t('nav.status') })).toBeTruthy();
  expect(liveRegionBreaches(document.body)).toEqual([]);
});

test('the approvals strip announces its text only; the Reload button is its sibling', async () => {
  const m = mountApp({ capabilities: { signing: { ok: false, reason: 'runtime.approvalsUnavailable' } } }); await settle(m);
  const text = document.querySelector(`[aria-label="${t('runtime.approvals')}"]`)!;
  expect(text.className).toBe('strip-text'); expect(text.getAttribute('role')).toBe('alert'); expect(text.getAttribute('aria-label')).toBe(t('runtime.approvals'));
  const strip = text.parentElement!; expect(strip.getAttribute('role')).toBeNull();
  expect(strip.querySelector('button')!.parentElement).toBe(strip);
});

test('Activity: each move card is a plain container with one state announcer that starts with a hidden row prefix', async () => {
  const m = mountApp({ storage: storageWithMoves() }); await settle(m); await go(m, '/activity');
  const cards = [...document.querySelectorAll('.move-progress')];
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.getAttribute('role')).toBeNull(); expect(card.getAttribute('aria-live')).toBeNull();
    const state = card.querySelector('p.move-state')!;
    expect(state.getAttribute('role')).toBe('status'); expect(state.getAttribute('aria-live')).toBe('polite'); expect(state.getAttribute('aria-atomic')).toBe('true');
    const title = card.querySelector('h3')!.textContent!;
    expect(state.querySelector('.sr-only')!.textContent).toBe(t('move.stateFor', { title, time: card.querySelector('p.muted')!.textContent!.replace(/^Started /, '').replace(/\.$/, '') }));
    expect(card.querySelectorAll('[role="status"], [role="alert"], [aria-live]').length).toBeGreaterThan(1); // the check line and copy feedback stay
    expect(state.querySelector('button, a, h3')).toBeNull();
  }
});

test('the Move screen card has the same announcer without a prefix', async () => {
  const m = mountApp({ storage: storageWithMoves() }); await settle(m);
  await userEvent.setup().click(screen.getByRole('button', { name: t('move.across') }));
  const card = (await screen.findByRole('heading', { name: t('move.progressTitle') })).closest('.move-progress')!;
  expect(card.getAttribute('role')).toBeNull();
  const state = card.querySelector('p.move-state')!;
  expect(state.getAttribute('role')).toBe('status'); expect(state.querySelector('.sr-only')).toBeNull();
  expect(state.textContent).toMatch(/^(Waiting|Sent)/);
});

test('opening Activity does not turn an unchecked row into a changing announcement: unchecked holds unfinished rows only', async () => {
  const storage = memoryStorage();
  storage.setItem('polkapool:v2:polkadex-testnet:moves', JSON.stringify([move('done1', TX_HASH, 'delivered', 1000)]));
  const m = mountApp({ storage }); await settle(m); await go(m, '/activity');
  expect(m.services().move!.getSnapshot().unchecked).toEqual([]);
  expect(document.querySelector('p.move-state')!.textContent).toContain(t('move.state.delivered'));
});
