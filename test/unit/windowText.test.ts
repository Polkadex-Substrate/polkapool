// How a delivery window reads (UI-14): hours, then minutes, then seconds; never "1 hours" or "0.5 hours".
import { expect, test } from 'vitest';
import { windowText } from '../../src/features/bridge/windowText.ts';
import { limitVars, varsText } from '../../src/features/swap/format.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { nb } from '../helpers/nb.ts';

test.each([[3600, '1 hour'], [7200, '2 hours'], [5400, '90 minutes'], [60, '1 minute'], [120, '2 minutes'], [45, '45 seconds'], [1, '1 second']])('%s seconds reads %s', (seconds, text) => {
  expect(windowText(seconds)).toBe(text);
});

test('limitVars reads the wallet minimum, the protection maximum and the pool fee from config and the pool formula', () => {
  expect(limitVars(TESTNET)).toEqual({ walletMin: nb('1 PDEX'), protectionMax: '5%', poolFee: '0.3%' });
  const net = { ...TESTNET, limits: { ...TESTNET.limits, protectionMaxBps: 300 }, assets: { ...TESTNET.assets, PDEX: { ...TESTNET.assets.PDEX, minBalance: 2n * 10n ** 12n } } };
  expect(limitVars(net)).toMatchObject({ walletMin: nb('2 PDEX'), protectionMax: '3%' });
});

test('every caller of varsText gets the limits, and an issue variable of the same name wins', () => {
  expect(varsText(TESTNET, {})).toMatchObject({ walletMin: nb('1 PDEX'), protectionMax: '5%', poolFee: '0.3%' });
  expect(varsText(TESTNET, { walletMin: { text: 'x' } }).walletMin).toBe('x');
});
