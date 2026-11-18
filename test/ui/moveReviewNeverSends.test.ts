// N2: review() only reads. Whatever fails, nothing is signed or submitted, so an unrecognised error
// may truthfully say "nothing was sent" (move.routeUnchecked), not "unavailable".
import { describe, expect, test, vi } from 'vitest';
import { moveSetup } from '../helpers/moveSetup.ts';

const rich = { native: { free: 10n ** 18n, reserved: 0n, frozen: 0n }, usdt: { balance: 10n ** 15n, status: 'Liquid' as const } };
function nothingSent(f: ReturnType<typeof moveSetup>) {
  expect(f.chain.send).not.toHaveBeenCalled(); expect(f.evm.send).not.toHaveBeenCalled(); expect(f.f.sent).toHaveLength(0);
  expect(f.provider.request.mock.calls.filter(([a]) => /send|sign/i.test(a.method))).toEqual([]);
  expect(f.chain.sendSell ?? { mock: { calls: [] } }).toHaveProperty('mock.calls.length', 0);
}
describe('review() never sends', () => {
  const cases: Array<[string, (f: ReturnType<typeof moveSetup>) => void | Promise<void>, string | null]> = [
    ['a good outbound review', (f) => { f.f.setBalances(rich); f.c.setForm({ direction: 'out', text: '1' }); }, null],
    ['an invalid amount', (f) => { f.f.setBalances(rich); f.c.setForm({ direction: 'out', text: 'abc' }); }, 'move.amountInvalid'],
    ['a paused direction', (f) => { f.f.setBalances(rich); f.c.setForm({ direction: 'out', text: '1' }); f.halt(); }, 'move.paused'],
    ['the route read failing with an unrecognised error', (f) => { f.f.setBalances(rich); f.c.setForm({ direction: 'out', text: '1' }); vi.mocked(f.chain.route).mockRejectedValue(new Error('socket hang up')); }, 'move.routeUnchecked'],
    ['the fee read failing with an unrecognised error', (f) => { f.f.setBalances(rich); f.c.setForm({ direction: 'out', text: '1' }); vi.mocked(f.chain.fee).mockRejectedValue(new TypeError('x is undefined')); }, 'move.routeUnchecked'],
    ['an inbound quote failing with an unrecognised error', async (f) => { await f.c.connect(f.provider); vi.mocked(f.evm.quote).mockRejectedValue(new Error('rpc exploded')); f.c.setForm({ text: '1' }); }, 'move.routeUnchecked'],
  ];
  test.each(cases)('%s', async (_name, arrange, error) => {
    const f = moveSetup(); await arrange(f);
    await f.c.review();
    if (error) expect(f.c.getSnapshot()).toMatchObject({ review: null, error }); else expect(f.c.getSnapshot().review).not.toBeNull();
    nothingSent(f); f.c.stop();
  });
  test('a recognised error keeps its own line', async () => {
    const f = moveSetup({ bridge: { advisoryCaps: { in: { PDEX: null, USDT: 1n }, out: { PDEX: null, USDT: 1n } } } }); f.f.setBalances(rich);
    f.c.setForm({ direction: 'out', text: '5' }); await f.c.review();
    expect(f.c.getSnapshot().error).toBe('move.capExceeded'); nothingSent(f); f.c.stop();
  });
});
