import { expect, test } from 'vitest';
import { defaultSeed, ED, FEE, PDEX_UNIT } from '../../e2e/support/fakeNode.ts';

const user = `0x${'AB'.repeat(32)}`;

test('default funded wallet keeps its existing pool position', () => {
  const seed = defaultSeed(user);
  expect(seed.accounts[user.toLowerCase()]).toMatchObject({ free: 1000n * PDEX_UNIT, lp: seed.lpSupply / 100n });
  expect(seed.lpSupply).toBeGreaterThan(0n);
});

test('wallet without pool shares preserves funding and pool liquidity for minimum-removal screens', () => {
  const standard = defaultSeed(user);
  const seed = defaultSeed(user, { poolShares: false });
  expect(seed.accounts[user.toLowerCase()]).toEqual({ ...standard.accounts[user.toLowerCase()], lp: 0n });
  expect(seed.reserves).toEqual(standard.reserves);
  expect(seed.lpSupply).toBe(standard.lpSupply);
  // The screen's exact-in amount leaves positive dust after the known fake fee.
  const remainder = seed.accounts[user.toLowerCase()]!.free! - 9995n * PDEX_UNIT / 10n - FEE;
  expect(remainder).toBeGreaterThan(0n);
  expect(remainder).toBeLessThan(ED);
  expect(defaultSeed(user)).toEqual(standard);
});
