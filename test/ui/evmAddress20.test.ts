// Never sign with an Ethereum address that is not exactly 20 bytes: a typed
// or pasted recipient, the address the Ethereum wallet hands over, and the
// sell batch all stop before any wallet, with copy that says what is wrong.
import { describe, expect, test, vi } from 'vitest';
import { ETH, moveSetup, TX } from '../helpers/moveSetup.ts';
import { WRONG_EVM } from '../helpers/evmAddresses.ts';
import { t } from '../../src/copy/en.ts';

const typed = WRONG_EVM.filter(([, v]) => typeof v === 'string' && v !== `0x${'00'.repeat(20)}`) as ReadonlyArray<readonly [string, string]>;

describe('a typed or pasted Ethereum recipient', () => {
  test.each(typed)('%s is refused before any wallet with the 20-byte copy', async (_name, value) => {
    const f = moveSetup(); f.c.setForm({ direction: 'out', recipient: value }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.evmAddress' });
    expect(f.chain.describe).not.toHaveBeenCalled(); expect(f.chain.fee).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a 20-byte address with a broken mixed-case checksum is still refused, with the check-the-address copy', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out', recipient: '0x52908400098527886e0F7030069857D2E4169EE7' }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.invalid' }); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('the sell batch refuses the same way before the batch is described', async () => {
    const f = moveSetup({ sell: true }); f.c.setForm({ recipient: `0x${'00'.repeat(12)}${'ab'.repeat(20)}` }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.evmAddress' });
    expect(f.chain.describeSell).not.toHaveBeenCalled(); expect(f.chain.sendSell).not.toHaveBeenCalled(); f.c.stop();
  });
  test('the copy says how long an Ethereum address is', () => {
    expect(t('move.evmAddress')).toMatch(/0x/); expect(t('move.evmAddress')).toMatch(/40/);
    expect(t('move.evmWalletAddress')).toMatch(/20 bytes|40/);
  });
});

describe('the address the Ethereum wallet hands over', () => {
  const bad = `0x${'00'.repeat(12)}${'11'.repeat(20)}`;
  test.each(WRONG_EVM.filter(([, value]) => value !== undefined))('connect refuses %s and explains how to reconnect', async (_name, value) => {
    const f = moveSetup();
    vi.mocked(f.provider.request).mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [value]);
    await f.c.connect(f.provider);
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, evmWallet: null, review: null, error: 'move.evmWalletAddress' });
    expect(f.chain.send).not.toHaveBeenCalled();
    f.c.stop();
    expect(t('move.evmWalletAddress')).toBe('The Ethereum address failed. This check sent no funds. Use 0x then 40 digits or letters (20 bytes). Use 0 to 9, a to f or A to F. They cannot all be zero. Pick another account and connect again.');
  });
  test('a rejected account change does not deny a prior submission', async () => {
    const f = moveSetup();
    await f.c.connect(f.provider);
    await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.c.getSnapshot().record?.hash).toBe(TX);
    (f.events.get('accountsChanged') as unknown as (list: unknown) => void)([bad]);
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.evmWalletAddress', record: { hash: TX } });
    expect(f.evm.send).toHaveBeenCalledTimes(1);
    f.c.stop();
    expect(t('move.evmWalletAddress')).toContain('This check sent no funds.');
  });
  test('an account change to a wrong-length address disconnects with the same copy', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); expect(f.c.getSnapshot().evmAccount).toBe(ETH);
    (f.events.get('accountsChanged') as unknown as (list: unknown) => void)([bad]);
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.evmWalletAddress' }); f.c.stop();
  });
  test('a network switch back that returns a wrong-length account disconnects with the same copy', async () => {
    const f = moveSetup(); await f.c.connect(f.provider);
    vi.mocked(f.provider.request).mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [bad]);
    (f.events.get('chainChanged') as unknown as (id: unknown) => void)('0xaa36a7');
    await vi.waitFor(() => expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.evmWalletAddress' })); f.c.stop();
  });
  test('an explicit switch that returns a wrong-length account keeps no account', async () => {
    const f = moveSetup(); await f.c.connect(f.provider);
    (f.events.get('chainChanged') as unknown as (id: unknown) => void)('0x1');
    vi.mocked(f.provider.request).mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : method === 'eth_accounts' ? [bad] : null);
    await f.c.switchEvmChain();
    expect(f.c.getSnapshot()).toMatchObject({ evmAccount: null, error: 'move.evmWalletAddress' }); f.c.stop();
  });
});
