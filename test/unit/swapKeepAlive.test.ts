// FR-S4: keep_alive is true unless the user turns on "go below 1 PDEX".
// Both extrinsic shapes carry the flag as the last call argument.

import { describe, expect, test } from 'vitest';
import { buildSwapTx, planSwap } from '../../src/chain/swapTx.ts';
import { TESTNET } from '../../src/config/networks.ts';

const P = 10n ** 12n;
const quote = (kind: 'exactIn' | 'exactOut') => ({ kind, from: 'Native' as const, to: { WithId: '777001' } as const, amountIn: 100n * P, amountOut: 17_000_000n, consistency: 'match' as const });
const fakeApi = () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const api = { tx: { assetConversion: {
    swapExactTokensForTokens: (...args: unknown[]) => { calls.push({ method: 'swapExactTokensForTokens', args }); return {}; },
    swapTokensForExactTokens: (...args: unknown[]) => { calls.push({ method: 'swapTokensForExactTokens', args }); return {}; },
  } } };
  return { api, calls };
};

describe('swap tx keep_alive shapes', () => {
  test.each([['exactIn', 'swapExactTokensForTokens'], ['exactOut', 'swapTokensForExactTokens']] as const)('%s: default is keep_alive true, the toggle gives false', (kind, method) => {
    for (const [opt, expected] of [[undefined, true], [true, true], [false, false]] as const) {
      const plan = planSwap(quote(kind) as never, { protectionBps: 50, sendTo: 'es-recipient', ...(opt === undefined ? {} : { keepAlive: opt }) }, TESTNET.limits);
      expect(plan.keepAlive).toBe(expected);
      const { api, calls } = fakeApi();
      buildSwapTx(api, plan);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.method).toBe(method);
      expect(calls[0]!.args.at(-1)).toBe(expected);
      expect(calls[0]!.args.at(-2)).toBe('es-recipient');
    }
  });
});
