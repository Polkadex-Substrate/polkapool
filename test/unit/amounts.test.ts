import { describe, expect, test } from 'vitest';
import { parseAmount } from '../../src/core/amounts/parse.ts';
import { formatAmount, toDecimalString } from '../../src/core/amounts/format.ts';
import {
  U128_MAX, bpsDown, bpsUp, divDown, divUp, isqrt, maxBig, minBig, mulDivDown, mulDivUp, pow10,
} from '../../src/core/amounts/rounding.ts';
import { feeWithBuffer, leftAfter, maxSpend, spendableAsset, spendableNative } from '../../src/core/amounts/balances.ts';
import { bigBetween, CASES, mulberry32, SEED } from '../helpers/prng.ts';

const PDEX = 10n ** 12n;

describe('parseAmount grammar (explorer F-011, F-194)', () => {
  test.each([
    ['1', 12, 1_000_000_000_000n],
    ['0.5', 12, 500_000_000_000n],
    [' 10 ', 12, 10n * PDEX],
    ['1.786584', 6, 1_786_584n],
    ['0.000001', 6, 1n],
    ['007', 6, 7_000_000n],
  ])('accepts %s at %i decimals', (input, dec, want) => {
    expect(parseAmount(input, dec)).toEqual({ ok: true, value: want });
  });

  test.each([
    ['', 'empty'], ['   ', 'empty'], ['1,5', 'grammar'], ['1e5', 'grammar'], ['.5', 'grammar'], ['5.', 'grammar'],
    ['-1', 'negative'], ['+1', 'grammar'], ['1.2.3', 'grammar'], ['0x10', 'grammar'], ['1 000', 'grammar'],
    ['0', 'zero'], ['0.000', 'zero'], ['1.0000001', 'tooManyDecimals'], ['١', 'grammar'],
  ])('rejects %j as %s', (input, reason) => {
    expect(parseAmount(input, 6)).toEqual({ ok: false, reason });
  });

  test('more fractional digits than the token has is an error, never rounding', () => {
    expect(parseAmount('0.1234567', 6)).toEqual({ ok: false, reason: 'tooManyDecimals' });
  });

  test('u128 bound', () => {
    expect(parseAmount(U128_MAX.toString(), 0)).toEqual({ ok: true, value: U128_MAX });
    expect(parseAmount((U128_MAX + 1n).toString(), 0)).toEqual({ ok: false, reason: 'tooLarge' });
  });

  test('bad decimals throw', () => {
    expect(() => parseAmount('1', -1)).toThrow(RangeError);
    expect(() => parseAmount('1', 1.5)).toThrow(RangeError);
  });
});

describe('formatAmount rounding direction', () => {
  test('receive amounts round down, pay amounts round up', () => {
    expect(formatAmount(1_786_584n, 6, { maxFrac: 2, round: 'down' })).toBe('1.78');
    expect(formatAmount(1_786_584n, 6, { maxFrac: 2, round: 'up' })).toBe('1.79');
    expect(formatAmount(1_780_000n, 6, { maxFrac: 2, round: 'up' })).toBe('1.78');
  });
  test('groups thousands, trims zeros, never -0', () => {
    expect(formatAmount(1_234_567n * PDEX, 12, { maxFrac: 4, round: 'down' })).toBe('1,234,567');
    expect(formatAmount(0n, 12, { maxFrac: 4, round: 'down' })).toBe('0');
    expect(formatAmount(1n, 12, { maxFrac: 4, round: 'down' })).toBe('0');
    expect(formatAmount(1n, 12, { maxFrac: 4, round: 'up' })).toBe('0.0001');
    expect(formatAmount(1_500_000n, 6, { maxFrac: 6, round: 'down', group: false })).toBe('1.5');
  });
  test('maxFrac above decimals is clamped; negatives and bad maxFrac throw', () => {
    expect(formatAmount(15n, 1, { maxFrac: 5, round: 'down' })).toBe('1.5');
    expect(() => formatAmount(-1n, 6, { maxFrac: 2, round: 'down' })).toThrow(RangeError);
    expect(() => formatAmount(1n, 6, { maxFrac: -1, round: 'down' })).toThrow(RangeError);
  });
  test('property: parse(toDecimalString(x)) == x for every non-zero amount', () => {
    const rnd = mulberry32(SEED);
    for (let i = 0; i < CASES; i++) {
      const dec = Math.floor(rnd() * 19);
      const x = bigBetween(rnd, 1n, U128_MAX);
      expect(parseAmount(toDecimalString(x, dec), dec), `seed ${SEED} case ${i} x=${x} dec=${dec}`).toEqual({ ok: true, value: x });
    }
  });
  test('property: down <= exact <= up, and they differ by at most one display unit', () => {
    const rnd = mulberry32(SEED + 1);
    for (let i = 0; i < CASES; i++) {
      const dec = 1 + Math.floor(rnd() * 18);
      const maxFrac = Math.floor(rnd() * (dec + 1));
      const x = bigBetween(rnd, 0n, 10n ** 30n);
      const down = parseAmount(formatAmount(x, dec, { maxFrac, round: 'down', group: false }), dec);
      const up = parseAmount(formatAmount(x, dec, { maxFrac, round: 'up', group: false }), dec);
      const dv = down.ok ? down.value : 0n;
      const uv = up.ok ? up.value : 0n;
      expect(dv <= x && x <= uv).toBe(true);
      expect(uv - dv <= pow10(dec - maxFrac)).toBe(true);
    }
  });
});

describe('rounding helpers', () => {
  test('div and mulDiv', () => {
    expect(divDown(7n, 2n)).toBe(3n);
    expect(divUp(7n, 2n)).toBe(4n);
    expect(divUp(8n, 2n)).toBe(4n);
    expect(mulDivDown(10n, 3n, 4n)).toBe(7n);
    expect(mulDivUp(10n, 3n, 4n)).toBe(8n);
    expect(() => divDown(1n, 0n)).toThrow(RangeError);
    expect(() => divUp(-1n, 2n)).toThrow(RangeError);
    expect(() => mulDivDown(1n, -1n, 2n)).toThrow(RangeError);
  });
  test('bps', () => {
    expect(bpsDown(1_786_584n, 9950)).toBe(1_777_651n);
    expect(bpsUp(1_786_584n, 9950)).toBe(1_777_652n);
    expect(() => bpsDown(1n, -1)).toThrow(RangeError);
    expect(() => bpsUp(1n, 0.5)).toThrow(RangeError);
  });
  test('isqrt exact on squares and floors otherwise', () => {
    expect(isqrt(0n)).toBe(0n);
    expect(isqrt(1n)).toBe(1n);
    expect(isqrt(15n)).toBe(3n);
    expect(isqrt(16n)).toBe(4n);
    expect(isqrt(2_222_222_222_222_222n * 400_000_000n)).toBe(942_809_041_582n);
    const rnd = mulberry32(SEED + 2);
    for (let i = 0; i < 500; i++) {
      const n = bigBetween(rnd, 0n, U128_MAX * U128_MAX);
      const r = isqrt(n);
      expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
    }
    expect(() => isqrt(-1n)).toThrow(RangeError);
  });
  test('pow10 and min/max', () => {
    expect(pow10(0)).toBe(1n);
    expect(pow10(12)).toBe(PDEX);
    expect(() => pow10(-1)).toThrow(RangeError);
    expect(minBig(1n, 2n)).toBe(1n);
    expect(maxBig(1n, 2n)).toBe(2n);
  });
});

describe('balances: spendable, Max, Left after (FR-S8, UX rule 7.7, LLD 6.4)', () => {
  test('keep-alive keeps the existential deposit; reserved counts against frozen', () => {
    const b = { free: 1000n * PDEX, reserved: 0n, frozen: 0n };
    expect(spendableNative(b, PDEX, true)).toBe(999n * PDEX);
    expect(spendableNative(b, PDEX, false)).toBe(1000n * PDEX);
    expect(spendableNative({ free: 100n * PDEX, reserved: 0n, frozen: 40n * PDEX }, PDEX, true)).toBe(60n * PDEX);
    expect(spendableNative({ free: 100n * PDEX, reserved: 30n * PDEX, frozen: 40n * PDEX }, PDEX, true)).toBe(90n * PDEX); // untouchable = max(40 - 30, 1)
    expect(spendableNative({ free: PDEX / 2n, reserved: 0n, frozen: 0n }, PDEX, true)).toBe(0n);
  });
  test('PRD formula free - max(frozen, ED) whenever reserved = 0 (property)', () => {
    const rnd = mulberry32(SEED + 3);
    for (let i = 0; i < CASES; i++) {
      const free = bigBetween(rnd, 0n, 10n ** 20n);
      const frozen = bigBetween(rnd, 0n, 10n ** 20n);
      const want = maxBig(free - maxBig(frozen, PDEX), 0n);
      expect(spendableNative({ free, reserved: 0n, frozen }, PDEX, true)).toBe(want);
    }
  });
  test('assets: frozen, blocked or absent spend nothing', () => {
    expect(spendableAsset({ balance: 10n, status: 'Liquid' }, 1n, true)).toBe(9n);
    expect(spendableAsset({ balance: 10n, status: 'Liquid' }, 1n, false)).toBe(10n);
    expect(spendableAsset({ balance: 10n, status: 'Frozen' }, 1n, false)).toBe(0n);
    expect(spendableAsset({ balance: 10n, status: 'Blocked' }, 1n, false)).toBe(0n);
    expect(spendableAsset({ balance: 0n, status: 'none' }, 1n, true)).toBe(0n);
  });
  test('LLD E6: Max = 999 - 0.019408 x 1.2 = 998.9767104 PDEX; Left after = 1.0038816 PDEX', () => {
    const fee = 19_408_000_000n; // 0.019408 PDEX (testnet swap fee)
    const buffered = feeWithBuffer(fee, 2000);
    expect(buffered).toBe(23_289_600_000n);
    const spendable = spendableNative({ free: 1000n * PDEX, reserved: 0n, frozen: 0n }, PDEX, true);
    const max = maxSpend(spendable, buffered, 0n);
    expect(max).toBe(998_976_710_400_000n);
    expect(leftAfter(1000n * PDEX, [max, fee])).toBe(1_003_881_600_000n);
  });
  test('Max never negative; Left after can go negative to flag a plan that does not fit', () => {
    expect(maxSpend(5n, 10n, 0n)).toBe(0n);
    expect(leftAfter(5n, [3n, 3n])).toBe(-1n);
  });
});

describe('parse edge', () => {
  test('decimals above 38 are refused', () => {
    expect(() => parseAmount('1', 39)).toThrow(RangeError);
    expect(parseAmount(undefined as unknown as string, 6)).toEqual({ ok: false, reason: 'empty' });
  });
});
