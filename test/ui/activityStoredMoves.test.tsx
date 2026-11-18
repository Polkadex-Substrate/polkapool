// @vitest-environment happy-dom
// Audit UI-10: saved moves are visible while the Polkadex connection or the
// Move chunk is down, read from this browser's storage, with their actions
// disabled and the reason given. Review S1 L1: on a config without a bridge
// saved PDEX moves are readable, listed and exported as moves.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { loaders } from '../../src/features/bridge/loaders.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { movesKey, readStoredMoves } from '../../src/features/bridge/shared.ts';
import { savedMoveAssetId, TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { ETH, ALICE } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const inProgress = savedMove({ id: 'busy', state: 'delivery', created: 2000, timeoutSeconds: 3600 });
const done = savedMove({ id: 'done', state: 'delivered', created: 1000, hash: `0x${'9d'.repeat(32)}` });
const lost = savedMove({ id: 'lost', state: 'unknown', hash: null, commitment: null, created: 500 });
function seeded(rows = [inProgress, done, lost]) { const s = memoryStorage(); s.setItem(movesKey(TESTNET.id), encodeMoves(rows)); return s; }

test.each(['loading', 'failed', 'offline'] as const)('with the Move history %s, saved moves are listed as last saved with their actions disabled and why', async (kind) => {
  vi.spyOn(loaders, 'controller').mockImplementation(() => kind === 'failed' ? Promise.reject(new Error('chunk unavailable')) : new Promise(() => {}));
  const m = mountApp({ storage: seeded(), ...(kind === 'offline' ? { connect: () => new Promise<never>(() => {}) } : {}) }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  const history = await screen.findByRole('region', { name: t('move.historyTitle') });
  const items = within(history).getAllByRole('listitem');
  expect(items).toHaveLength(3);
  expect(within(items[0]!).getByText(inProgress.hash!)).toBeTruthy();
  expect(within(items[0]!).getByText(t('move.windowHour'))).toBeTruthy();
  expect(within(items[0]!).getByText(t('move.state.unchecked'))).toBeTruthy();
  expect(within(items[1]!).getByText(t('move.state.delivered'))).toBeTruthy();
  for (const item of [items[0]!, items[2]!]) {
    expect((within(item).getByRole('button', { name: t('move.recheck') }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(item).getByText(t('move.check.offline'))).toBeTruthy();
  }
  expect(within(items[1]!).queryByRole('button', { name: t('move.recheck') })).toBeNull();
  expect(within(items[2]!).queryByLabelText(t('move.recoverHash'))).toBeNull();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('the stored list is replaced by the live one when the Move controller arrives', async () => {
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  const real = loaders.controller;
  vi.spyOn(loaders, 'controller').mockImplementation(async () => { await gate; return real(); });
  const m = mountApp({ storage: seeded([inProgress]) }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  await screen.findByText(t('move.check.offline'));
  await act(async () => { release(); await flush(); await flush(); });
  expect(screen.queryByText(t('move.check.offline'))).toBeNull();
  expect((screen.getByRole('button', { name: t('move.recheck') }) as HTMLButtonElement).disabled).toBe(false);
});

const pdexIn = savedMove({ id: 'pdexin', form: { direction: 'in', asset: 'PDEX', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
  route: { ...savedMove().route, asset: 'PDEX', assetId: '0', localDecimals: 12, evmDecimals: 18 }, amount: '1000000000000000000',
  evmTx: { from: ETH, to: savedMove().route.contract, data: '0x4800', value: '0x0' }, state: 'delivered' });

test('with no bridge in the config, a saved PDEX move is readable, listed read-only and exported as a move (review S1 L1)', async () => {
  const noBridge = { ...TESTNET, bridge: null };
  const storage = seeded([pdexIn]);
  expect(readStoredMoves(storage, noBridge)).toMatchObject({ rejected: 0, records: [{ id: 'pdexin' }] });
  const m = mountApp({ storage, net: noBridge }); await settle(m);
  await act(async () => { await m.router.navigate('/activity'); await flush(); });
  const history = await screen.findByRole('region', { name: t('move.historyTitle') });
  expect(within(history).getByText(pdexIn.hash!)).toBeTruthy();
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:test'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: t('activity.export') }));
  expect(download).toHaveBeenCalledOnce();
  const backup = JSON.parse(await blob.text());
  expect(backup.moves.map((r: { id: string }) => r.id)).toEqual(['pdexin']); expect(backup.movesUnreadable).toBeUndefined();
});

test('with no bridge in the config, a PDEX row with another asset id is still refused', () => {
  const storage = seeded([{ ...pdexIn, route: { ...pdexIn.route, assetId: '5' } }]);
  expect(readStoredMoves(storage, { ...TESTNET, bridge: null }).rejected).toBe(1);
});

test('the id a saved row must carry: the configured one, PDEX falls back to the native id only, USDT has none without the asset', () => {
  expect(savedMoveAssetId(TESTNET, 'PDEX')).toBe(TESTNET.bridge!.nativeAssetId);
  expect(savedMoveAssetId({ ...TESTNET, bridge: null }, 'PDEX')).toBe('0');
  expect(savedMoveAssetId({ ...TESTNET, assets: { ...TESTNET.assets, USDT: null } }, 'USDT')).toBeNull();
});
