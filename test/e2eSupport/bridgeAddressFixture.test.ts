import { expect, test } from 'vitest';
import { bridgeAddressFixture } from '../../e2e/support/bridgeAddressFixture.ts';
import { parseMoves, movesForAccount } from '../../src/features/bridge/history.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, hash } from '../helpers/moveSetup.ts';

test.each(['in', 'out'] as const)('%s browser address fixture survives the production history reader and belongs to the connected wallet', (direction) => {
  const fixture = bridgeAddressFixture(direction, ALICE);
  const parsed = parseMoves(JSON.stringify([fixture]), TESTNET);
  expect(parsed.rejected).toBe(0); expect(parsed.records).toHaveLength(1);
  expect(movesForAccount(parsed.records, ALICE, hash)).toHaveLength(1);
  expect(parsed.records[0]!.recipient).toBe(fixture.recipient);
  expect(parsed.records[0]!.sender).toBe(fixture.sender);
});
