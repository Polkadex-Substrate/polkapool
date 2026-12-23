// @vitest-environment happy-dom
// #123: links to the Polkadex explorer. Its transaction page is /tx/<block>/<hash>: checked on the live site on
// 2026-12-23, a hash alone opens an error page. The public explorer is mainnet only, so a testnet record must never
// link there. A link is shown only for a transaction in a final block whose number is known.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { activityKey, type ActivityRecord } from '../../src/core/activity/activity.ts';
import { MAINNET, TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { eventsForResult } from '../../src/chain/submit.ts';
import type { ReactElement } from 'react';
import { TxProgress } from '../../src/ui/TxProgress.tsx';
import { TxTracker } from '../../src/features/swap/TxTracker.tsx';
import { PoolTxTracker } from '../../src/features/pool/PoolTxTracker.tsx';
import type { TxStateName } from '../../src/core/lifecycle/txMachine.ts';
import { ALICE } from '../helpers/moveSetup.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const HASH = `0x${'ab'.repeat(32)}`, BLOCK = `0x${'11'.repeat(32)}`;
const LINK = 'View on the explorer (opens in a new tab)';
const HREF = `https://explorer.polkadex.ee/tx/13727953/${HASH}`;

describe('network configuration', () => {
  test('mainnet uses the explorer pages that exist, and testnet has none', () => {
    expect(MAINNET.explorer).toEqual({ extrinsicUrl: 'https://explorer.polkadex.ee/tx/{block}/{hash}', accountUrl: 'https://explorer.polkadex.ee/account/{address}' });
    expect(TESTNET.explorer).toEqual({ extrinsicUrl: null, accountUrl: null });
  });
  test.each([
    ['a testnet transaction link to the mainnet explorer', TESTNET, { extrinsicUrl: 'https://explorer.polkadex.ee/tx/{block}/{hash}', accountUrl: null }, 'explorer.extrinsicUrl points a testnet at the mainnet explorer'],
    ['a testnet account link to the mainnet explorer', TESTNET, { extrinsicUrl: null, accountUrl: 'https://explorer.polkadex.ee/account/{address}' }, 'explorer.accountUrl points a testnet at the mainnet explorer'],
    ['an insecure link', MAINNET, { extrinsicUrl: 'http://explorer.example/tx/{hash}', accountUrl: null }, 'explorer.extrinsicUrl must be https://'],
    ['a link that is not a URL', MAINNET, { extrinsicUrl: null, accountUrl: 'nowhere/{address}' }, 'explorer.accountUrl is not a URL'],
    ['a transaction link without the hash', MAINNET, { extrinsicUrl: 'https://explorer.example/tx/{block}', accountUrl: null }, 'explorer.extrinsicUrl must contain {hash}'],
    // Without the block the public explorer shows an error page, and the app would link before the block is final.
    ['a public explorer link without the block', MAINNET, { extrinsicUrl: 'https://explorer.polkadex.ee/tx/{hash}', accountUrl: null }, 'explorer.extrinsicUrl must contain {block} for the public explorer'],
    ['an account link without the address', MAINNET, { extrinsicUrl: null, accountUrl: 'https://explorer.example/account' }, 'explorer.accountUrl must contain {address}'],
  ])('refuses %s', (_name, net, explorer, problem) => {
    expect(validateConfig({ ...net, explorer } as PolkadexNetworkConfig)).toContain(problem);
  });
  test('accepts the shipped links', () => {
    for (const net of [MAINNET, TESTNET]) expect(validateConfig(net).filter(p => p.startsWith('explorer.'))).toEqual([]);
  });
});

describe('the block number of an included transaction', () => {
  const at = (type: string, blockNumber?: unknown) => eventsForResult({
    status: { type, asInBlock: { toHex: () => BLOCK }, asFinalized: { toHex: () => BLOCK } }, events: [], ...(blockNumber === undefined ? {} : { blockNumber }),
  } as never, null)[0];
  test.each(['InBlock', 'Finalized'])('%s carries it', type => {
    expect(at(type, { toNumber: () => 13727953, toString: () => '13727953' })).toMatchObject({ blockHash: BLOCK, blockNumber: 13727953 });
  });
  // polkadot.js reports 0 when it could not read the header.
  test.each([undefined, 0, { toString: () => '0' }, { toString: () => 'x' }])('%s is not a block number', value => {
    expect(at('Finalized', value)).not.toHaveProperty('blockNumber');
  });
});

describe('the tracker', () => {
  const tracker = (name: TxStateName, over: Record<string, unknown> = {}) => render(<TxProgress net={MAINNET} title="Your swap" state={{ name }} retracted={false}
    supportCode="code" txHash={HASH} blockNumber={13727953} vars={{}} result={null} againLabel="Again" onAgain={() => {}} {...over} />);
  test('links a final transaction to its page', () => {
    tracker('finalized');
    const link = screen.getByRole('link', { name: 'Check this reference on the network (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe(HREF); expect(link.getAttribute('target')).toBe('_blank'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
  test('links a final failure too', () => { tracker('failed'); expect(screen.getByRole('link', { name: 'Check this reference on the network (opens in a new tab)' }).getAttribute('href')).toBe(HREF); });
  test.each<[string, TxStateName, Record<string, unknown>]>([
    ['the block is not final yet', 'inBlock', {}], ['the block number is unknown', 'finalized', { blockNumber: undefined }],
    ['the hash is malformed', 'finalized', { txHash: '0x12' }], ['the network has no explorer', 'finalized', { net: TESTNET }],
  ])('shows no link while %s', (_why, name, over) => { tracker(name, over); expect(screen.queryByRole('link')).toBeNull(); });
});

describe('the Swap and Pool trackers pass the block on', () => {
  test.each(['swap', 'add', 'remove'] as const)('%s', kind => {
    const tx = { state: { name: 'finalized', blockHash: BLOCK }, retracted: false, feePaid: null, result: null, after: null,
      record: { id: 'r', account: ALICE, supportCode: 'code', amounts: {}, legs: [{ txHash: HASH, blockHash: BLOCK, blockNumber: 13727953 }] } };
    const snap = kind === 'swap'
      ? { account: null, tx: { ...tx, from: 'PDEX', to: 'USDT' }, quote: null, preflight: { max: null } }
      : { account: null, tx: { ...tx, plan: { kind } }, state: null, form: { side: 'PDEX' }, remove: { maxShares: null } };
    const Tracker = (kind === 'swap' ? TxTracker : PoolTxTracker) as unknown as (p: Record<string, unknown>) => ReactElement;
    render(<Tracker svc={{ net: MAINNET, session: null }} snap={snap} onAgain={() => {}} />);
    expect(screen.getByRole('link').getAttribute('href')).toBe(HREF);
  });
});

describe('Activity', () => {
  const record = (net: PolkadexNetworkConfig, over: Partial<ActivityRecord> = {}, leg: Partial<ActivityRecord['legs'][0]> = {}): ActivityRecord => ({
    v: 1, id: 'aaaa1111', network: net.id, account: ALICE, kind: 'swap', pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, state: 'finalized', createdMs: 1000, updatedMs: 1000,
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'finalized', txHash: HASH, blockHash: BLOCK, blockNumber: 13727953, sentBlock: 10, ...leg }],
    amounts: { in: '1000000000000', outMin: '1000000' }, appCommit: 'test', supportCode: '0xaaaa1111', ...over,
  });
  async function open(net: Readonly<PolkadexNetworkConfig>, r: ActivityRecord) {
    const storage = memoryStorage(); storage.setItem(activityKey(net.id), JSON.stringify([r]));
    const m = mountApp({ storage, net }); await settle(m);
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await m.router.navigate('/activity'); await flush(); });
    await screen.findAllByRole('button', { name: 'Copy details' });
    return within(screen.getByRole('main'));
  }
  const linked = { ...TESTNET, explorer: { extrinsicUrl: 'https://explorer.example/tx/{block}/{hash}', accountUrl: null } };
  test('a finished record links to its own transaction', async () => {
    const main = await open(linked, record(linked));
    expect(main.getByRole('link', { name: LINK }).getAttribute('href')).toBe(`https://explorer.example/tx/13727953/${HASH}`);
  });
  test('a testnet record has no explorer link', async () => {
    const main = await open(TESTNET, record(TESTNET)); expect(main.queryByRole('link', { name: LINK })).toBeNull();
  });
  test.each<[string, Partial<ActivityRecord>, Partial<ActivityRecord['legs'][0]>]>([
    ['is not final', { state: 'inBlock' }, { state: 'inBlock' }], ['was imported and not checked', { unverified: true }, {}],
  ])('a record that %s has no explorer link', async (_why, over, leg) => {
    const main = await open(linked, record(linked, over, leg)); expect(main.queryByRole('link', { name: LINK })).toBeNull();
  });
});

describe('the wallet menu', () => {
  async function menu(accountUrl: string | null) {
    const m = mountApp({ net: { ...TESTNET, explorer: { extrinsicUrl: null, accountUrl } } }); await settle(m);
    await act(async () => { await m.services().wallet!.connect('polkadot-js'); await flush(); });
    await act(async () => { within(screen.getByRole('banner')).getByRole('button', { expanded: false }).click(); await flush(); });
    return within(screen.getByRole('group', { name: 'Your accounts' }));
  }
  const NAME = 'View this account on the explorer (opens in a new tab)';
  test('links the selected account where the network has an explorer', async () => {
    const link = (await menu('https://explorer.example/account/{address}')).getByRole('link', { name: NAME });
    expect(link.getAttribute('href')).toBe(`https://explorer.example/account/${ALICE}`); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.className).toContain('wallet-explorer'); // 44px high, as the other explorer link
  });
  test('has no account link otherwise', async () => { expect((await menu(null)).queryByRole('link', { name: NAME })).toBeNull(); });
});
