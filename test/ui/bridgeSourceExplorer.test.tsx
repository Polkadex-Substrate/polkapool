// @vitest-environment happy-dom
import { useEffect, useSyncExternalStore } from 'react';
import { memoryStorage, flush } from '../helpers/fakeSession.ts';
import { encodeMoves } from '../../src/features/bridge/history.ts';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory, MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { ALICE, ETH, hash, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(cleanup);
const HASH = `0x${'aB'.repeat(32)}`;
function setup(net: Readonly<PolkadexNetworkConfig>, record: MoveRecord) {
  const snapshot = { record, unchecked: [] } as unknown as MoveSnapshot;
  const poll = vi.fn(), recoverHash = vi.fn();
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll, recoverHash } as unknown as MoveController;
  const svc = { net, hash, factories: { now: () => 1000 } } as AppServicesValue;
  render(<MemoryRouter><MoveProgress svc={svc} c={c} /></MemoryRouter>);
  return { poll, recoverHash };
}
const incoming = () => savedMove({ hash: HASH, sender: ETH, recipient: ALICE, form: { direction: 'in', asset: 'USDT', text: '1', recipient: ALICE } });
const configured = { ...TESTNET, explorer: { ...TESTNET.explorer, extrinsicUrl: 'https://explorer.example/transactions/{hash}?network=testnet' } };

test.each(['Sepolia Etherscan', 'Custom Explorer'])('incoming source link names the configured %s', (name) => {
  setup({ ...TESTNET, bridge: { ...TESTNET.bridge!, explorerName: name } }, incoming());
  const link = screen.getByRole('link', { name: `View on ${name}` });
  expect(link.getAttribute('href')).toBe(`${TESTNET.bridge!.explorerUrl}/tx/${HASH}`);
  expect(link.getAttribute('target')).toBe('_blank'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});
test.each([null, `0x${'cd'.repeat(32)}`])('outbound source link names the wallet reference with delivery reference %s', commitment => {
  const p = setup(configured, savedMove({ hash: HASH, commitment }));
  if (commitment) expect(screen.getByText(commitment)).toBeTruthy();
  const link = screen.getByRole('link', { name: 'Check the reference from the wallet you used' });
  expect(link.getAttribute('href')).toBe(`https://explorer.example/transactions/${HASH}?network=testnet`);
  expect(link.getAttribute('target')).toBe('_blank'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(p.poll).not.toHaveBeenCalled(); expect(p.recoverHash).not.toHaveBeenCalled();
});
test.each([null, 'not-a-hash', '0x1234'])('a missing or malformed outbound reference %s has no source link', (reference) => {
  setup(configured, savedMove({ hash: reference })); expect(screen.queryByRole('link', { name: 'Check the reference from the wallet you used' })).toBeNull();
});
test('outbound sources stay unlinked when no Polkadex template is configured', () => {
  setup(TESTNET, savedMove({ hash: HASH })); expect(screen.queryByRole('link', { name: 'Check the reference from the wallet you used' })).toBeNull();
});
test('incoming sources stay unlinked when bridge configuration is absent', () => {
  setup({ ...TESTNET, bridge: null }, incoming()); expect(screen.queryByRole('link')).toBeNull();
});

const byBlock = { ...TESTNET, explorer: { ...TESTNET.explorer, extrinsicUrl: 'https://explorer.example/tx/{block}/{hash}' } };
const walletLink = { name: 'Check the reference from the wallet you used' };
const finalSource = { hash: HASH, block: 12 };

test.each(['delivery', 'delivered', 'failed'] as const)('outbound %s links the wallet hash at its final block', state => {
  const p = setup(byBlock, savedMove({ hash: HASH, state, finalSource }));
  expect(screen.getByRole('link', walletLink).getAttribute('href')).toBe(`https://explorer.example/tx/12/${HASH}`);
  expect(screen.getByText(HASH)).toBeTruthy();
  expect(p.poll).not.toHaveBeenCalled();
});
test('an unreadable outbound result can still link its known final position', () => {
  setup(byBlock, savedMove({ hash: HASH, state: 'unreadable', sourceBlock: 13, commitment: null }));
  expect(screen.getByRole('link', walletLink).getAttribute('href')).toBe(`https://explorer.example/tx/13/${HASH}`);
});
test.each([
  savedMove({ hash: HASH }),
  savedMove({ hash: HASH, state: 'unreadable', sourceBlock: 0, commitment: null }),
  savedMove({ hash: HASH, state: 'unreadable', sourceBlock: 9, commitment: null }),
  savedMove({ hash: HASH, state: 'source', commitment: null, finalSource }),
  savedMove({ hash: HASH, state: 'failed', ended: 'notSent', finalSource }),
  savedMove({ hash: HASH, network: 'other', finalSource }),
  savedMove({ hash: HASH, finalSource: { ...finalSource, hash: `0x${'12'.repeat(32)}` } }),
  savedMove({ hash: HASH, finalSource, route: { ...savedMove().route, contract: ETH } }),
])('outbound #%# keeps the reference without an unverified block link', row => {
  setup(byBlock, row);
  expect(screen.queryByRole('link', walletLink)).toBeNull();
  expect(screen.getByText(HASH)).toBeTruthy();
});
test('a known final block cannot enable links on the shipped testnet', () => {
  setup(TESTNET, savedMove({ hash: HASH, finalSource }));
  expect(screen.queryByRole('link', walletLink)).toBeNull();
});

function activity(net: Readonly<PolkadexNetworkConfig>, count = 1) {
  const storage = memoryStorage();
  storage.setItem('polkapool:v2:polkadex-testnet:moves', encodeMoves(Array.from({ length: count }, (_, i) =>
    savedMove({ id: 'finished' + i, hash: i ? '0x' + '66'.repeat(32) : HASH, state: 'delivered' }))));
  const f = moveSetup({ net, storage, sourceGate: async () => ({ state: 'failed', block: 12 }) });
  f.c.stop();
  const svc = { net, hash, factories: { now: () => 1000 } } as AppServicesValue;
  function Activity() {
    const { history } = useSyncExternalStore(f.c.subscribe, f.c.getSnapshot);
    useEffect(() => { f.c.start(); return () => f.c.stop(); }, []);
    return <MoveHistory svc={svc} c={f.c} records={history} />;
  }
  render(<MemoryRouter><Activity /></MemoryRouter>);
  return f;
}

test('opening Activity before services start restores a finished link exactly once', async () => {
  const f = activity(byBlock);
  const link = await screen.findByRole('link', walletLink);
  expect(link.getAttribute('href')).toBe(`https://explorer.example/tx/12/${HASH}`);
  expect(f.chain.source).toHaveBeenCalledTimes(1);
  expect(f.c.getSnapshot().history[0]!.state).toBe('delivered');
});

test.each([configured, TESTNET])('no block scan for an explorer that does not use blocks', async net => {
  const f = activity(net);
  await flush();
  expect(f.chain.source).not.toHaveBeenCalled();
});

test('Activity serializes repairs and does not retry missing positions on the next render', async () => {
  const f = activity(byBlock, 2);
  let release!: () => void;
  vi.mocked(f.chain.source).mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({ state: 'pending' });
  }));
  await flush();
  expect(f.chain.source).toHaveBeenCalledTimes(1);
  release();
  await screen.findByRole('link', walletLink);
  await flush();
  expect(screen.getAllByRole('link', walletLink)).toHaveLength(1);
  expect(f.chain.source).toHaveBeenCalledTimes(2);
});

test('leaving Activity before the queue starts cancels all link lookups', async () => {
  const f = activity(byBlock);
  cleanup();
  await flush();
  expect(f.chain.source).not.toHaveBeenCalled();
});
