// What a wallet that receives USDT still needs in PDEX before it can do anything with it (#108): the 1 PDEX minimum and
// 0.1 PDEX for fees.
import { expect, test } from 'vitest';
import * as amount from '../../src/core/bridge/amount.ts';

const P = 10n ** 12n;
const lacking = (free: bigint, frozen = 0n, reserved = 0n) =>
  (amount as unknown as { pdexLacking?: (n: object, min: bigint) => bigint | null }).pdexLacking?.({ free, frozen, reserved }, P);

test.each([
  ['nothing', 0n, 0n, 0n, 11n * P / 10n], ['the minimum only', P, 0n, 0n, P / 10n], ['one unit short', 11n * P / 10n - 1n, 0n, 0n, 1n],
  ['just enough', 11n * P / 10n, 0n, 0n, null], ['plenty', 1000n * P, 0n, 0n, null],
  ['all of it locked', 5n * P, 5n * P, 0n, P / 10n], ['a lock that a reserve covers', 5n * P, 5n * P, 5n * P, null],
])('%s', (_name, free, frozen, reserved, want) => { expect(lacking(free, frozen, reserved)).toBe(want); });
