// PRD J2 step 3: an Ethereum address that is not the connected Ethereum wallet
// is the one irreversible field of a move out, so it is confirmed like a
// pasted Polkadex address, on every path that can reach a typed recipient.
import { describe, expect, test, vi } from 'vitest';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { ETH, moveSetup } from '../helpers/moveSetup.ts';
import { memoryStorage } from '../helpers/fakeSession.ts';
import { TESTNET } from '../../src/config/networks.ts';

// One wrong character in an all-lower-case address passes EIP-55, so only the tick catches it.
const OTHER = `0x${'ab'.repeat(20)}`;
const outbound = async (o: Parameters<typeof moveSetup>[0] = {}) => {
  const f = moveSetup(o); if (!o.sell) f.c.setForm({ direction: 'out' }); return f;
};

describe('a typed Ethereum recipient must be confirmed (J2 step 3)', () => {
  test('moving out to an address that is not the connected wallet needs the tick before the wallet opens', async () => {
    const f = await outbound(); await f.c.connect(f.provider); f.c.setForm({ recipient: OTHER }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: OTHER, pasted: true }); expect(f.c.getSnapshot().recipientConfirmed).toBe(false);
    await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.confirmEvmAddress'); expect(f.chain.send).not.toHaveBeenCalled();
    f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.chain.send).toHaveBeenCalledOnce(); expect(f.c.getSnapshot().record).toMatchObject({ recipient: OTHER, form: { direction: 'out' } }); f.c.stop();
  });
  test('a typed address with no Ethereum wallet connected is typed, not connected', async () => {
    const f = await outbound(); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: ETH, pasted: true });
    await f.c.confirm(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('the connected wallet, empty or typed in any letter case, needs no tick', async () => {
    const MIXED = '0x52908400098527886E0F7030069857D2E4169EE7';
    const f = await outbound(); f.c.setForm({ recipient: '' }); await f.c.connect(f.provider); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: ETH, pasted: false });
    await f.c.confirm(); expect(f.chain.send).toHaveBeenCalledOnce(); f.c.stop();
    const g = await outbound(); vi.mocked(g.provider.request).mockImplementation(async ({ method }) => method === 'eth_chainId' ? '0xaa36a7' : [MIXED]);
    await g.c.connect(g.provider); g.c.setForm({ recipient: MIXED.toLowerCase() }); await g.c.review();
    expect(g.c.getSnapshot().review).toMatchObject({ recipient: MIXED.toLowerCase(), pasted: false });
    await g.c.confirm(); expect(g.chain.send).toHaveBeenCalledOnce(); g.c.stop();
  });
  test('the one-approval sell to a typed address needs the tick before the batch is signed', async () => {
    const f = await outbound({ sell: true }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: ETH, pasted: true });
    await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.confirmEvmAddress'); expect(f.chain.sendSell).not.toHaveBeenCalled();
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.sendSell).toHaveBeenCalledOnce(); f.c.stop();
    const g = await outbound({ sell: true }); await g.c.connect(g.provider); await g.c.review();
    expect(g.c.getSnapshot().review).toMatchObject({ recipient: ETH, pasted: false }); g.c.stop();
  });
  test('changing the address, the connected wallet or the review clears the tick', async () => {
    const f = await outbound(); await f.c.connect(f.provider); f.c.setForm({ recipient: OTHER }); await f.c.review(); f.c.confirmRecipient(true);
    f.c.setForm({ recipient: `0x${'cd'.repeat(20)}` }); expect(f.c.getSnapshot()).toMatchObject({ review: null, recipientConfirmed: false });
    await f.c.review(); f.c.confirmRecipient(true);
    (f.events.get('accountsChanged') as unknown as (list: unknown) => void)([`0x${'ef'.repeat(20)}`]); expect(f.c.getSnapshot()).toMatchObject({ review: null, recipientConfirmed: false });
    await f.c.review(); f.c.confirmRecipient(true); f.c.closeReview(); expect(f.c.getSnapshot().recipientConfirmed).toBe(false);
    await f.c.review(); f.c.confirmRecipient(true); f.c.disconnectEvm(); expect(f.c.getSnapshot().recipientConfirmed).toBe(false);
    f.c.stop();
  });
  test('unticking while the last checks run stops before the wallet', async () => {
    const f = await outbound(); await f.c.review(); f.c.confirmRecipient(true);
    vi.mocked(f.chain.head).mockImplementation(async () => { f.c.confirmRecipient(false); return 10; });
    await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.confirmEvmAddress'); expect(f.chain.send).not.toHaveBeenCalled();
    expect(f.c.getSnapshot().record).toBeNull(); f.c.stop();
  });
  test('typing the connected wallet then switching the wallet makes the same text a typed address', async () => {
    const f = await outbound(); await f.c.connect(f.provider); await f.c.review(); expect(f.c.getSnapshot().review!.pasted).toBe(false);
    (f.events.get('accountsChanged') as unknown as (list: unknown) => void)([OTHER]); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: ETH, pasted: true });
    await f.c.confirm(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
});

describe('a typed recipient never comes back by itself after a reload', () => {
  test('history restores the last form without its recipient', async () => {
    const storage = memoryStorage(), f = moveSetup({ storage }); f.c.setForm({ direction: 'out', recipient: OTHER }); await f.c.review();
    f.c.confirmRecipient(true); await f.c.confirm(); expect(f.chain.send).toHaveBeenCalledOnce(); f.c.stop();
    const next = new MoveController(f.deps);
    expect(next.getSnapshot().record).toMatchObject({ recipient: OTHER });
    expect(next.getSnapshot().form).toMatchObject({ direction: 'out', asset: 'USDT', recipient: '' });
  });
  test('a saved journey restores the form without its recipient and the journey file does not keep it', () => {
    const storage = memoryStorage(), f = moveSetup({ storage });
    storage.setItem('polkapool:v1:polkadex-testnet:journey', JSON.stringify({ network: TESTNET.genesisHash,
      checkpoint: { id: 'local1', account: f.c.getSnapshot().account, from: 'PDEX', to: 'USDT', callHex: '0x2e00', hash: null, firstBlock: 10 },
      form: { direction: 'out', asset: 'USDT', text: '10', recipient: OTHER } }));
    const next = new MoveController(f.deps);
    expect(next.getSnapshot().checkpoint).toMatchObject({ id: 'local1' }); expect(next.getSnapshot().form).toMatchObject({ text: '10', recipient: '' });
    next.setForm({ recipient: OTHER });
    expect(JSON.parse(storage.getItem('polkapool:v1:polkadex-testnet:journey')!).form.recipient).toBe('');
    f.c.stop();
  });
});
