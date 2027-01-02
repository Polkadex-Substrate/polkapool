// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoveHistory } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import { ALICE, BOB, ETH, hash } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { dateTimeText } from '../../src/ui/dateTime.ts';

afterEach(cleanup);
function show(records: MoveRecord[], bridge = TESTNET.bridge) {
  const snapshot = { account: ALICE, history: records, unchecked: [] } as unknown as MoveSnapshot;
  const c = { getSnapshot: () => snapshot, subscribe: () => () => {}, poll: vi.fn() } as unknown as MoveController;
  const svc = { net: { ...TESTNET, bridge }, hash, factories: { now: () => 1000 } } as AppServicesValue;
  render(<MemoryRouter><MoveHistory svc={svc} c={c} records={records} /></MemoryRouter>);
  return c;
}
const incoming = () => savedMove({ id: 'incoming', form: { direction: 'in', asset: 'PDEX', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
  route: { ...savedMove().route, asset: 'PDEX', assetId: '0', localDecimals: 12, evmDecimals: 18 }, amount: '1000000000000000001', state: 'source' });

test('an incoming receipt identifies the asset, both networks, exact reviewed units and start time', () => {
  const record = incoming(); show([record]);
  expect(screen.getByRole('heading', { level: 2, name: t('move.historyTitle') })).toBeTruthy();
  expect(screen.getByRole('heading', { level: 3, name: 'Move PDEX from Sepolia to Polkadex testnet' })).toBeTruthy();
  expect(screen.queryByText('Sending account on Polkadex')).toBeNull();
  expect(screen.getByText('Amount reviewed for this move: 1.000000000000000001 PDEX')).toBeTruthy();
  expect(screen.getByText(t('activity.when', { time: dateTimeText(record.created) }))).toBeTruthy();
  expect(screen.queryByText(t('move.progressTitle'))).toBeNull();
  expect(screen.getByText(t('move.state.source'))).toBeTruthy();
});

test('an outgoing receipt keeps its local precision and rechecks that exact saved move', () => {
  const record = savedMove({ amount: '1234567', state: 'delivery' }); const c = show([record]);
  expect(screen.getByRole('heading', { level: 3, name: 'Move tUSDT from Polkadex testnet to Sepolia' })).toBeTruthy();
  expect(screen.getByText('Amount reviewed for this move: 1.234567 tUSDT')).toBeTruthy();
  const sender = screen.getByText('Sending account on Polkadex', { selector: 'dt' });
  expect(sender.nextElementSibling?.querySelector('.move-address')?.textContent).toBe(record.sender);
  expect(screen.getByText(t('move.state.delivery'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t('move.recheck') })); expect(c.poll).toHaveBeenCalledExactlyOnceWith(record.id);
});

test('a pending permission waits for the sending network without claiming a transfer', () => {
  show([{ ...incoming(), approval: true }]);
  expect(screen.getByText('Waiting for the sending network to confirm this in full.')).toBeTruthy();
  expect(screen.queryByText(/Amount reviewed for this move:|Reviewed transfer amount:/)).toBeNull();
  expect(document.querySelector('.activity-amounts')).toBeNull();
});

test('a permission receipt is not presented as a completed transfer or a transferred amount', () => {
  show([{ ...incoming(), approval: true, state: 'approved' }]);
  expect(screen.getByRole('heading', { level: 3, name: 'Allow PDEX spending on Sepolia' })).toBeTruthy();
  expect(screen.queryByText(/Amount reviewed for this move:|Reviewed transfer amount:/)).toBeNull();
  expect(document.querySelector('.activity-amounts')).toBeNull();
  expect(screen.getByText(t('move.state.approved'))).toBeTruthy();
});

test('a past permission does not ask the user to send again after a later delivery', () => {
  show([
    { ...incoming(), created: 2000, state: 'delivered' },
    { ...incoming(), id: 'permission', hash: '0x' + 'ef'.repeat(32), commitment: null, approval: true, state: 'approved', timeoutSeconds: null },
  ]);
  expect(screen.getByText(t('move.state.delivered'))).toBeTruthy();
  const item = screen.getByRole('heading', { name: 'Allow PDEX spending on Sepolia' }).closest('li')!;
  expect(within(item).getByText('The spend limit was set. This step did not move your tokens. A move needs its own approval. Before you approve it, check the move and its latest fee.')).toBeTruthy();
});

test('a combined sell receipt identifies the two actions without treating the reviewed amount as delivered', () => {
  show([savedMove({ state: 'source', sell: { amountIn: '1000000000000', minOut: '1000000', quoteOut: '2000000', tokenFee: '0', actualOut: null, leftover: null } })]);
  expect(screen.getByRole('heading', { level: 3, name: 'Swap PDEX and move tUSDT to Sepolia' })).toBeTruthy();
  expect(screen.getByText('Amount reviewed for this move: 1 tUSDT')).toBeTruthy();
  expect(screen.getByText(t('move.state.source'))).toBeTruthy();
});

test('unconfigured destination naming stays generic instead of naming an Ethereum mainnet', () => {
  show([savedMove(), incoming()], null);
  for (const name of [
    'Move tUSDT from Polkadex testnet to the network on the other end',
    'Move PDEX from the network on the other end to Polkadex testnet',
  ]) expect(screen.getByRole('heading', { level: 3, name })).toBeTruthy();
});

test('history uses list semantics with a separate named heading for each saved transfer', () => {
  show([savedMove(), { ...incoming(), id: 'other', recipient: BOB }]);
  const list = screen.getByRole('list', { name: t('move.historyTitle') });
  const items = within(list).getAllByRole('listitem'); expect(items).toHaveLength(2);
  expect(items.map((item) => within(item).getByRole('heading', { level: 3 }).textContent)).toEqual([
    'Move tUSDT from Polkadex testnet to Sepolia', 'Move PDEX from Sepolia to Polkadex testnet',
  ]);
});
