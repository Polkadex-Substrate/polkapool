import { afterEach, expect, test, vi } from 'vitest';
import { bridgeAddressFixture, pendingEthereumAnswer, PENDING_ETHEREUM_READS } from '../../e2e/support/bridgeAddressFixture.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { MoveController } from '../../src/features/bridge/controller.ts';
import { parseMoves, movesForAccount } from '../../src/features/bridge/history.ts';
import { movesKey } from '../../src/features/bridge/shared.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { flush, memoryStorage } from '../helpers/fakeSession.ts';
import { ALICE, hash, moveSetup } from '../helpers/moveSetup.ts';

afterEach(() => { vi.restoreAllMocks(); });

test.each(['in', 'out'] as const)('%s browser address fixture survives the production history reader and belongs to the connected wallet', (direction) => {
  const fixture = bridgeAddressFixture(direction, ALICE);
  const parsed = parseMoves(JSON.stringify([fixture]), TESTNET);
  expect(parsed.rejected).toBe(0); expect(parsed.records).toHaveLength(1);
  expect(movesForAccount(parsed.records, ALICE, hash)).toHaveLength(1);
  expect(parsed.records[0]!.recipient).toBe(fixture.recipient);
  expect(parsed.records[0]!.sender).toBe(fixture.sender);
});

test('the browser spec\'s fake Ethereum node answers every read a waiting saved move in makes on load, and that move stays waiting', async () => {
  const storage = memoryStorage(); storage.setItem(movesKey(TESTNET.id), JSON.stringify([bridgeAddressFixture('in', ALICE, 1000)]));
  const asked: string[] = [];
  const evm = new EvmBridge(TESTNET.bridge!, async (method) => { asked.push(method); return pendingEthereumAnswer(method); });
  const s = moveSetup({ storage, net: { bridge: TESTNET.bridge } }); s.c.stop();
  const c = new MoveController({ ...s.deps, evm }); c.setAccount({ address: ALICE, signer: {} }); c.start();
  for (let i = 0; i < 5; i++) await flush();
  // Audit MON-10 (DECISIONS 205): with no receipt the sender's nonce is asked for by reference.
  expect(new Set(asked)).toEqual(new Set(PENDING_ETHEREUM_READS));
  expect(c.getSnapshot().history.map((r) => [r.id, r.state, r.evmNonce, r.replacement])).toEqual([['copyaddress', 'source', undefined, undefined]]);
  expect(() => pendingEthereumAnswer('eth_getTransactionCount')).toThrow('unexpected Ethereum call eth_getTransactionCount');
  c.stop();
});
