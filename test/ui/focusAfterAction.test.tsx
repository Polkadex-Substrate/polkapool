// @vitest-environment happy-dom
// UI-11: after each action, focus is on the element the design names, never on body.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import type { VerifyResult } from '../../src/chain/verifyTx.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { replaceMoveScreen } from '../../src/features/swap/SwapPage.tsx';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { t } from '../../src/copy/en.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush, memoryStorage, TX_HASH } from '../helpers/fakeSession.ts';
import { ALICE, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { pickDirection } from '../helpers/direction.ts';

beforeAll(async () => { await Promise.all([loaders.screen(), loaders.controller()]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const unsent = (digit: string, createdMs: number): ActivityRecord => ({
  v: 1, id: digit.repeat(8), network: TESTNET.id, account: ALICE, kind: 'swap', state: 'unconfirmed', createdMs, updatedMs: createdMs,
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'unconfirmed', note: 'noHash' }], amounts: { in: '1000000000000', outMin: '1000000' },
  pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: `0x${digit.repeat(8)}`,
});
const sent = (digit: string, createdMs: number): ActivityRecord => ({
  v: 1, id: digit.repeat(8), network: TESTNET.id, account: ALICE, kind: 'swap', state: 'broadcast', createdMs, updatedMs: createdMs,
  legs: [{ chain: 'polkadex', kind: 'swap', state: 'broadcast', txHash: TX_HASH, sentBlock: 10 }], amounts: { in: '1000000000000', outMin: '1000000' },
  pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: `0x${digit.repeat(8)}`,
});
const found: VerifyResult = { found: true, finalized: true, blockHash: TX_HASH, blockNumber: 11, outcome: { ok: true },
  swap: { amountIn: 1000000000000n, amountOut: 1000000n, pathFirst: 'Native', pathLast: { WithId: '777001' } }, liquidity: null, feePaid: 123n };

async function openActivity(records: ActivityRecord[], moves: MoveRecord[] = []) {
  const storage = memoryStorage(); storage.setItem(activityKey(TESTNET.id), JSON.stringify(records));
  if (moves.length) storage.setItem(movesKey(TESTNET.id), encodeMoves(moves));
  const m = mountApp({ storage }); await settle(m);
  await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
  await screen.findByRole('heading', { level: 1, name: t('nav.activity') });
  if (records.length) await screen.findByRole('region', { name: t('activity.localTitle') });
  if (moves.length) await screen.findByRole('region', { name: t('move.historyTitle') });
  return m;
}
const rows = () => [...document.querySelectorAll<HTMLElement>('ul.activity > li')];
const dismissOf = (row: HTMLElement) => within(row).getByRole('button', { name: t('activity.dismiss') });
const notBody = () => expect(document.activeElement).not.toBe(document.body);

test('Dismiss asks inline first and focus goes to Keep record, the default; Keep record returns to Dismiss and removes nothing', async () => {
  const m = await openActivity([unsent('a', 3000), unsent('b', 2000), unsent('c', 1000)]); const user = userEvent.setup();
  const row = rows()[1]!; await user.click(dismissOf(row));
  const group = within(row).getByRole('group', { name: t('activity.dismissConfirm') });
  const keep = within(group).getByRole('button', { name: t('activity.dismissNo') }), remove = within(group).getByRole('button', { name: t('activity.dismissYes') });
  expect(document.activeElement).toBe(keep); expect(keep.className).toBe('btn btn-ghost btn-sm'); expect(remove.className).toBe('btn btn-secondary btn-sm');
  expect(group.querySelector('[role="status"], [aria-live]')).toBeNull();
  expect(within(row).queryByRole('button', { name: t('activity.dismiss') })).toBeNull();
  await user.click(keep);
  expect(document.activeElement).toBe(dismissOf(row)); expect(m.services().activity.getSnapshot()).toHaveLength(3);
});

test('Escape in the confirmation acts as Keep record', async () => {
  const m = await openActivity([unsent('a', 3000)]); const user = userEvent.setup();
  const row = rows()[0]!; await user.click(dismissOf(row)); await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(dismissOf(row)); expect(m.services().activity.getSnapshot()).toHaveLength(1);
});

test('only a plain Escape acts as Keep record: other keys and a composing Escape do nothing', async () => {
  await openActivity([unsent('a', 3000)]); const user = userEvent.setup();
  const row = rows()[0]!; await user.click(dismissOf(row));
  const group = within(row).getByRole('group', { name: t('activity.dismissConfirm') });
  fireEvent.keyDown(group, { key: 'a' }); fireEvent.keyDown(group, { key: 'Escape', isComposing: true });
  expect(within(row).getByRole('group', { name: t('activity.dismissConfirm') })).toBeTruthy();
  fireEvent.keyDown(group, { key: 'Escape' });
  expect(within(row).queryByRole('group')).toBeNull();
});

test('Remove record deletes and focus lands on the next row, else the previous row, else the page heading', async () => {
  const m = await openActivity([unsent('a', 3000), unsent('b', 2000), unsent('c', 1000)]); const user = userEvent.setup();
  const [first, second, third] = rows() as [HTMLElement, HTMLElement, HTMLElement];
  await user.click(dismissOf(second)); await user.click(screen.getByRole('button', { name: t('activity.dismissYes' ) }));
  expect(m.services().activity.getSnapshot().map((r) => r.id)).toEqual(['aaaaaaaa', 'cccccccc']);
  expect(document.activeElement).toBe(third); expect(third.getAttribute('tabindex')).toBe('-1');
  expect(screen.getByRole('status', { name: t('activity.results') }).textContent).toBe(t('activity.resultCount', { n: '2' }));
  await user.click(dismissOf(third)); await user.click(screen.getByRole('button', { name: t('activity.dismissYes') }));
  expect(document.activeElement).toBe(first);
  await user.click(dismissOf(first)); await user.click(screen.getByRole('button', { name: t('activity.dismissYes') }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: t('nav.activity') })); notBody();
});

test('2: a hand check on a filtered list keeps the row, with its result and the kept note, until the filter changes; focus does not move', async () => {
  const m = await openActivity([sent('a', 1000)]); const user = userEvent.setup();
  vi.spyOn(m.services().session!, 'verify').mockResolvedValue(found);
  await user.selectOptions(screen.getByRole('combobox', { name: t('activity.status') }), 'pending');
  const check = screen.getByRole('button', { name: t('activity.verify') }); await user.click(check);
  await act(async () => { await flush(); });
  expect(m.services().activity.getSnapshot()[0]!.state).toBe('finalized');
  expect(rows()).toHaveLength(1); expect(screen.getByText(t('activity.keptByCheck'))).toBeTruthy(); expect(screen.getByText(t('activity.found'))).toBeTruthy();
  expect(document.activeElement).toBe(check); expect(screen.getByRole('status', { name: t('activity.results') }).textContent).toBe(t('activity.resultCount', { n: '1' }));
  await user.selectOptions(screen.getByRole('combobox', { name: t('activity.status') }), 'completed'); await user.selectOptions(screen.getByRole('combobox', { name: t('activity.status') }), 'pending');
  expect(rows()).toHaveLength(0); expect(screen.queryByText(t('activity.keptByCheck'))).toBeNull();
});

test('2: a move checked by hand with Check again stays in the filtered list the same way', async () => {
  const move = savedMove({ id: 'm1', state: 'delivery', hash: TX_HASH, timeoutSeconds: 3600 });
  const m = await openActivity([], [move]); const user = userEvent.setup();
  await user.selectOptions(screen.getByRole('combobox', { name: t('activity.status') }), 'pending');
  vi.mocked(m.chain.source).mockResolvedValue({ state: 'sent', commitment: `0x${'44'.repeat(32)}` } as never); m.evmDelivered.mockResolvedValue(true);
  const again = within(document.querySelector('.move-progress') as HTMLElement).getByRole('button', { name: t('move.recheck') }); await user.click(again);
  await act(async () => { await flush(); });
  expect(document.querySelector('.move-progress')).not.toBeNull(); expect(screen.getByText(t('activity.keptByCheck'))).toBeTruthy();
  // The finished move has no Check again any more, so the card heading takes focus: never body.
  expect(document.activeElement).toBe(within(document.querySelector('.move-progress') as HTMLElement).getByRole('heading'));
});

test('2b: a row removed by a background change while focus is inside it hands focus to the next row, never body', async () => {
  const m = await openActivity([unsent('a', 3000), sent('b', 2000), sent('c', 1000)]);
  const [, second, third] = rows() as [HTMLElement, HTMLElement, HTMLElement];
  within(second).getByRole('button', { name: t('activity.verify') }).focus();
  act(() => { m.services().activity.remove('bbbbbbbb'); });
  expect(document.activeElement).toBe(third); notBody();
});

test('2b: the only row removed behind the person\'s back hands focus to the page heading', async () => {
  const m = await openActivity([sent('a', 3000)]);
  within(rows()[0]!).getByRole('button', { name: t('activity.verify') }).focus();
  act(() => { m.services().activity.remove('aaaaaaaa'); });
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: t('nav.activity') }));
});

test('3: Copy details keeps its element and focus across a background update, and the old feedback clears', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
  const m = await openActivity([sent('a', 1000)]); const user = userEvent.setup();
  const copy = screen.getByRole('button', { name: t('activity.copy') }); await user.click(copy);
  await act(async () => { await flush(); });
  expect(screen.getByText(t('activity.copied'))).toBeTruthy(); expect(document.activeElement).toBe(copy);
  act(() => { m.services().activity.upsert({ ...m.services().activity.getSnapshot()[0]!, state: 'finalized', updatedMs: 5000 }); });
  expect(screen.getByRole('button', { name: t('activity.copy') })).toBe(copy); expect(document.activeElement).toBe(copy);
  expect(screen.queryByText(t('activity.copied'))).toBeNull();
});

// A move card with a controller stub, as in recoveryIdentity tests.
const unknown = () => savedMove({ hash: null, commitment: null, state: 'unknown' });
function card() {
  const snapshot = { record: unknown(), unchecked: [] } as unknown as MoveSnapshot;
  const recoverHash = vi.fn();
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, recoverHash, poll: vi.fn(async () => 'pending') } as unknown as MoveController;
  const svc = { net: TESTNET, hash, factories: { now: () => 1000 } } as AppServicesValue;
  const content = () => <MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>;
  const view = render(content());
  return { recoverHash, update: (record: MoveRecord) => { snapshot.record = record; view.rerender(content()); } };
}
const REF = `0x${'ab'.repeat(32)}`;
const input = () => screen.getByRole('textbox', { name: t('move.recoverHash') });

test('4a: a recovery reference saved on a move card puts focus on that card\'s Check again', async () => {
  const p = card(), user = userEvent.setup();
  p.recoverHash.mockImplementation(async () => { p.update({ ...unknown(), hash: REF, state: 'source' }); return null; });
  await user.type(input(), REF); await user.keyboard('{Enter}');
  await act(async () => { await flush(); });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t('move.recheck') }));
});

test('4a: with no Check again on the card (a finished move) focus goes to the card heading', async () => {
  const p = card(), user = userEvent.setup();
  p.recoverHash.mockImplementation(async () => { p.update({ ...unknown(), hash: REF, state: 'delivered' }); return null; });
  await user.type(input(), REF); await user.keyboard('{Enter}');
  await act(async () => { await flush(); });
  const heading = screen.getByRole('heading', { name: t('move.progressTitle') });
  expect(document.activeElement).toBe(heading); expect(heading.getAttribute('tabindex')).toBe('-1');
});

test('4c: a rejected reference keeps focus on the input', async () => {
  const p = card(), user = userEvent.setup();
  p.recoverHash.mockResolvedValue('move.referenceOther');
  await user.type(input(), REF); await user.keyboard('{Enter}');
  await act(async () => { await flush(); });
  expect(document.activeElement).toBe(input());
});

test('4b: a recovery reference saved for a staged swap puts focus on Check this swap', async () => {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  // Exercise a first visit where the Move screen resolves after the mode click (#98).
  replaceMoveScreen();
  const load = loaders.screen;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  vi.spyOn(loaders, 'screen').mockImplementationOnce(async () => { await gate; return load(); });
  const localSwap = vi.fn(async () => ({ state: 'pending' as const }));
  const m = mountApp({ storage, chain: { localSwap, locate: vi.fn(async () => true) } as never }); const user = userEvent.setup();
  await act(async () => { await flush(); });
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })); await act(async () => { await flush(); });
  try {
    await user.click(screen.getByRole('button', { name: t('move.across') }));
    expect(screen.getByText(t('move.loading'))).toBeTruthy();
  } finally {
    release();
  }
  await user.type(await screen.findByLabelText(t('move.recoverHash')), TX_HASH); await user.keyboard('{Enter}');
  await act(async () => { await flush(); });
  expect(m.services().move!.getSnapshot().checkpoint!.hash).toBe(TX_HASH);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Check this swap' }));
});

// e2e swapRecoverySaving at 320 px: the swap check started by the saved reference ends after the person has
// already moved on to Retry saving; that late enable must not pull focus away (rule 5b: never from a control in use).
async function stagedSwapWithSlowCheck(failSave: boolean) {
  const storage = memoryStorage(); storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
    checkpoint: { id: 'local1', account: ALICE, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 }, form: { direction: 'out', asset: 'USDT', text: '10', recipient: ETH } }));
  let finish!: () => void;
  const localSwap = vi.fn(() => new Promise<{ state: 'pending' }>((resolve) => { finish = () => resolve({ state: 'pending' }); }));
  const m = mountApp({ storage, chain: { localSwap, locate: vi.fn(async () => true) } as never }); const user = userEvent.setup();
  await act(async () => { await flush(); });
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('wallet.connectWallet') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })); await act(async () => { await flush(); });
  await user.click(screen.getByRole('button', { name: t('move.across') }));
  if (failSave) vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  await user.type(await screen.findByLabelText(t('move.recoverHash')), TX_HASH); await user.keyboard('{Enter}');
  await act(async () => { await flush(); });
  expect(m.services().move!.getSnapshot().checkpoint!.hash).toBe(TX_HASH);
  expect(screen.getByRole('button', { name: t('move.checkSwap') }).matches(':disabled')).toBe(true);
  return { m, user, finish: async () => { await act(async () => { finish(); await flush(); }); } };
}

test('4b: when the check that follows the saved reference ends later, focus still moves to Check this swap if the person has not moved it', async () => {
  const { finish } = await stagedSwapWithSlowCheck(false);
  await finish();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Check this swap' }));
});

test('4b: a person who moved to Retry saving and pressed Enter before that check ended keeps focus and the announced result', async () => {
  const { user, finish } = await stagedSwapWithSlowCheck(true);
  const retry = screen.getByRole('button', { name: t('move.recovery.retry') });
  const status = screen.getByRole('status', { name: t('move.recovery.status') });
  retry.focus(); await user.keyboard('{Enter}');
  expect(status.textContent).toBe(t('move.recovery.failed'));
  await finish();
  expect(document.activeElement).toBe(retry);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('status', { name: t('move.recovery.status') }).textContent).toBe(t('move.recovery.failed'));
  expect(document.activeElement).toBe(retry);
});

test('5c: Confirm in the Move review puts focus on the Latest move heading', async () => {
  const m = mountApp(); await settle(m); const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: t('move.across') }));
  await user.click(await screen.findByRole('button', { name: t('move.connectPolkadex') }));
  await user.click(screen.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) })); await act(async () => { await flush(); });
  await pickDirection(user, 'out');
  await user.type(screen.getByLabelText(/^Amount/), '1'); await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), ETH);
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('checkbox', { name: t('move.confirmEvmAddressCheck', { chain: 'Sepolia' }) }));
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') })); await act(async () => { await flush(); });
  const heading = await screen.findByRole('heading', { name: t('move.progressTitle') });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(heading); expect(heading.getAttribute('tabindex')).toBe('-1');
});
