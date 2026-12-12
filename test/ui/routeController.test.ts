import { describe, expect, test, vi } from 'vitest';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { ALICE, ETH, TX, hash, moveSetup } from '../helpers/moveSetup.ts';

const PASTED = encodeSs58(new Uint8Array(32).fill(9), hash);
const GENERIC = encodeSs58(new Uint8Array(32).fill(9), hash, 42);
const BROKEN = `${PASTED.slice(0, -1)}${PASTED.endsWith('a') ? 'b' : 'a'}`;

describe('guided routes preset the staged journey (FR-R1)', () => {
  test('buy moves USDT in first; sell swaps PDEX first; leaving a route keeps the form', () => {
    const f = moveSetup();
    f.c.startRoute('buy');
    expect(f.c.getSnapshot()).toMatchObject({ form: { direction: 'in', asset: 'USDT', text: '' }, workspace: { stage: 'move', swapFirst: false, route: 'buy' } });
    f.c.setForm({ text: '5' }); f.c.startRoute('buy'); expect(f.c.getSnapshot().form.text).toBe('5');
    f.c.startRoute('sell');
    expect(f.c.getSnapshot()).toMatchObject({ form: { direction: 'out', asset: 'USDT', text: '' }, workspace: { swapFirst: true, route: 'sell' } });
    f.c.startRoute(null); expect(f.c.getSnapshot()).toMatchObject({ form: { direction: 'out' }, workspace: { route: null, swapFirst: true } }); f.c.stop();
  });
  test('an active route cannot change during a read or an open review, then cancellation permits a new choice', async () => {
    const f = moveSetup();
    await f.c.connect(f.provider);
    f.c.startRoute('buy'); f.c.setForm({ text: '1' });
    const reading = f.c.review();
    expect(f.c.getSnapshot().busy).toBe(true);
    f.c.startRoute('sell');
    expect(f.c.getSnapshot().workspace.route).toBe('buy');
    await reading;
    const review = f.c.getSnapshot().review;
    expect(review).not.toBeNull();
    f.c.startRoute(null);
    expect(f.c.getSnapshot().workspace.route).toBe('buy');
    expect(f.c.getSnapshot().review).toBe(review);
    f.c.closeReview(); f.c.startRoute('sell');
    expect(f.c.getSnapshot()).toMatchObject({ form: { direction: 'out', text: '' }, workspace: { route: 'sell' } });
    f.c.stop();
  });
  test('a move in flight or a saved swap is never replaced by a route preset', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    const record = f.c.getSnapshot().record;
    expect(f.c.pending()).toBe(true);
    f.c.startRoute('buy'); expect(f.c.getSnapshot()).toMatchObject({ form: { direction: 'out' }, workspace: { route: null } });
    expect(f.c.getSnapshot().record).toBe(record);
    const g = moveSetup(); g.c.setForm({ direction: 'out' }); g.c.setWorkspace({ stage: 'localOut', outAsset: 'USDT', swapFirst: true });
    vi.spyOn(g.deps.session, 'describe').mockReturnValue({ callHex: '0x2e00', section: 'assetConversion', method: 'swap', args: {} });
    g.c.observeSwap({ head: null, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: { id: 'local1', account: ALICE, legs: [{ txHash: TX }] } } } as never);
    g.c.startRoute('buy'); expect(g.c.getSnapshot()).toMatchObject({
      form: { direction: 'out' }, workspace: { stage: 'localOut', route: null }, checkpoint: { id: 'local1', hash: TX },
    });
    f.c.stop(); g.c.stop();
  });
});

describe('moving in to a pasted Polkadex address when no Polkadex wallet is connected (J7)', () => {
  const inbound = async () => { const f = moveSetup({ account: null }); await f.c.connect(f.provider); return f; };
  test('without a wallet or an address, the screen asks for one', async () => {
    const f = await inbound(); await f.c.review(); expect(f.c.getSnapshot().error).toBe('move.connectPolkadex'); f.c.stop();
  });
  test.each([['another network prefix', GENERIC], ['a broken checksum', BROKEN], ['an Ethereum address', ETH], ['text', 'hello']])('%s is refused', async (_name, value) => {
    const f = await inbound(); f.c.setPastedRecipient(value); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.pastedInvalid' }); expect(f.evm.quote).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a valid address is reviewed as pasted and must be confirmed before the Ethereum wallet opens', async () => {
    const f = await inbound(); f.c.setPastedRecipient(`  ${PASTED} `); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: PASTED, pasted: true }); expect(f.c.getSnapshot().recipientConfirmed).toBe(false);
    const to = vi.mocked(f.evm.quote).mock.calls[0]![2]; expect(to).toBe(`0x${'09'.repeat(32)}`);
    await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.confirmAddress'); expect(f.evm.send).not.toHaveBeenCalled();
    f.c.confirmRecipient(true); await f.c.confirm();
    expect(f.evm.send).toHaveBeenCalledOnce(); expect(f.c.getSnapshot().record).toMatchObject({ recipient: PASTED, form: { direction: 'in' } }); f.c.stop();
  });
  test('a new review or a changed address needs a new confirmation', async () => {
    const f = await inbound(); f.c.setPastedRecipient(PASTED); await f.c.review(); f.c.confirmRecipient(true);
    await f.c.review(); expect(f.c.getSnapshot().recipientConfirmed).toBe(false);
    f.c.confirmRecipient(true); f.c.setPastedRecipient(PASTED); expect(f.c.getSnapshot()).toMatchObject({ recipientConfirmed: false, review: null }); f.c.stop();
  });
  test('a connected Polkadex wallet always wins over a pasted address', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); f.c.setPastedRecipient(PASTED); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ recipient: ALICE, pasted: false });
    await f.c.confirm(); expect(f.evm.send).toHaveBeenCalledOnce(); f.c.stop();
  });
  test('moving out still needs a connected Polkadex wallet', async () => {
    const f = moveSetup({ account: null }); f.c.setForm({ direction: 'out' }); f.c.setPastedRecipient(PASTED); await f.c.review();
    expect(f.c.getSnapshot().error).toBe('move.connectPolkadex'); f.c.stop();
  });
  test('a pasted address cannot be changed while a move is in flight', async () => {
    const f = await inbound(); f.c.setPastedRecipient(PASTED); await f.c.review(); f.c.confirmRecipient(true); await f.c.confirm();
    f.c.setPastedRecipient(''); expect(f.c.getSnapshot().pastedRecipient).toBe(PASTED); f.c.stop();
  });
});

describe('the route switch covers every leg of its route (M9 review M4)', () => {
  test('with Buy paused, the move-in leg of the Buy route is refused before any wallet; a plain move in is not', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); f.c.startRoute('buy'); f.c.setForm({ text: '1' }); f.routeHalt();
    await f.c.review(); expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.paused' }); expect(f.evm.quote).not.toHaveBeenCalled();
    f.c.startRoute(null); await f.c.review(); expect(f.c.getSnapshot().review).not.toBeNull(); f.c.stop();
  });
  test('with Sell paused, the staged move-out leg of the Sell route is refused', async () => {
    const f = moveSetup(); f.c.startRoute('sell'); f.c.setWorkspace({ swapFirst: false }); f.c.setForm({ text: '1' }); f.routeHalt();
    await f.c.review(); expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.paused' }); expect(f.chain.fee).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a route paused after the review stops its leg right before the wallet', async () => {
    const f = moveSetup(); await f.c.connect(f.provider); f.c.startRoute('buy'); f.c.setForm({ text: '1' }); await f.c.review();
    vi.mocked(f.chain.head).mockImplementation(async () => { f.routeHalt(); return 10; });
    await f.c.confirm(); expect(f.c.getSnapshot().error).toBe('move.paused'); expect(f.evm.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test('the move switch and the route switch are read separately', () => {
    const f = moveSetup(); expect(f.c.allows('in')).toBe(true); expect(f.c.allowsRoute('in')).toBe(true);
    f.routeHalt(); expect(f.c.allows('in')).toBe(true); expect(f.c.allowsRoute('in')).toBe(false);
    f.halt(); expect(f.c.allows('out')).toBe(false); f.c.stop();
  });
});
