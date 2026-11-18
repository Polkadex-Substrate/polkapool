// N5: a number and its symbol never split across lines, and Activity search still treats that space as a space.
import { expect, test } from 'vitest';
import { amountText } from '../../src/features/swap/format.ts';
import { filterLocalActivity } from '../../src/features/activity/filter.ts';
import { TESTNET } from '../../src/config/networks.ts';
import type { ActivityRecord } from '../../src/core/activity/activity.ts';

test('amountText joins the number and the symbol with U+00A0', () => {
  expect(amountText(TESTNET, 10n ** 12n, 'PDEX', 'down')).toBe('1 PDEX');
  expect(amountText(TESTNET, 10n ** 12n, 'PDEX', 'down', false)).toBe('1');
});
test('Activity search reads U+00A0 in a pasted query as a space', () => {
  const r = { v: 1, id: 'aaaaaaaa', network: TESTNET.id, account: 'x', kind: 'swap', createdMs: 1, updatedMs: 1, state: 'failed',
    legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }], amounts: { in: '1000000000000', outMin: '1000000' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' },
    appCommit: 't', supportCode: '0xaaaaaaaa' } as unknown as ActivityRecord;
  expect(filterLocalActivity([r], TESTNET, 'all', 'pdex usdt', 'all', 'newest')).toHaveLength(1);
  expect(filterLocalActivity([r], TESTNET, 'all', 'pdex\u00a0usdt', 'all', 'newest')).toHaveLength(1);
});
