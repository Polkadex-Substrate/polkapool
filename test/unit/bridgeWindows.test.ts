import { expect, test } from 'vitest';
import { TESTNET } from '../../src/config/networks.ts';
import { encodeMoves, parseMoves, parseMovesKeeping } from '../../src/features/bridge/history.ts';
import { deliveryWindowElapsed } from '../../src/features/bridge/shared.ts';
import { savedMove } from '../helpers/savedMove.ts';
import { ALICE, ETH } from '../helpers/moveSetup.ts';

test('history preserves the reviewed window through backups even when the current network uses a different window', () => {
  const record = savedMove({ timeoutSeconds: 7200 });
  const restored = parseMoves(encodeMoves([record]), TESTNET);
  expect(restored.rejected).toBe(0);
  expect(restored.records[0]).toMatchObject({ timeoutSeconds: 7200, state: 'source', commitment: null });
  expect(parseMoves(encodeMoves(restored.records), { ...TESTNET, bridge: null }).records).toEqual(restored.records);
});

test.each(['absent', 'null'] as const)('a legacy %s window remains explicitly unknown after repeated exports', (kind) => {
  const record = savedMove({ timeoutSeconds: null });
  if (kind === 'absent') delete record.timeoutSeconds;
  const restored = parseMoves(encodeMoves([record]), TESTNET);
  expect(restored.rejected).toBe(0); expect(restored.records[0]).toHaveProperty('timeoutSeconds', null);
  expect(parseMoves(encodeMoves(restored.records), TESTNET).records[0]).toHaveProperty('timeoutSeconds', null);
});

test('an imported allowance approval never adopts a claimed transfer window', () => {
  const record = savedMove({ approval: true, form: { direction: 'in', asset: 'USDT', text: '1', recipient: '' }, sender: ETH, recipient: ALICE,
    evmTx: { from: ETH, to: ETH, data: '0x4800', value: '0x0' }, timeoutSeconds: 3600 });
  const restored = parseMoves(encodeMoves([record]), TESTNET);
  expect(restored.rejected).toBe(0);
  expect(restored.records[0]).toMatchObject({ approval: true, timeoutSeconds: null, state: 'source', commitment: null });
});

test.each([-1, 0.5, '3600', true, [], {}, Number.MAX_SAFE_INTEGER, 9_007_199_254_741].map((value) => [value]))('an invalid saved window %j is rejected and its original record retained', (timeoutSeconds) => {
  const raw = JSON.stringify({ ...JSON.parse(encodeMoves([savedMove()]))[0], timeoutSeconds });
  const parsed = parseMovesKeeping(raw, TESTNET);
  expect(parsed.records).toEqual([]); expect(parsed.rejected).toBe(1);
  expect(parsed.unreadable).toHaveLength(1); expect(parsed.unreadable[0]!.raw).toBe(raw);
});

test.each([0, 1, 3600, 86400, 172800, 9_007_199_254_740])('a valid historical window %s does not depend on today\'s config range (0 is no timeout, DECISIONS 187)', (timeoutSeconds) => {
  const parsed = parseMoves(encodeMoves([savedMove({ timeoutSeconds })]), TESTNET);
  expect(parsed.rejected).toBe(0); expect(parsed.records[0]).toHaveProperty('timeoutSeconds', timeoutSeconds);
});

test('elapsed guidance uses the saved duration, including the exact boundary, without changing the transfer state', () => {
  const record = savedMove();
  expect(deliveryWindowElapsed(record, record.created + 3_600_000 - 1)).toBe(false);
  expect(deliveryWindowElapsed(record, record.created + 3_600_000)).toBe(true);
  expect(deliveryWindowElapsed(record, record.created + 3_600_001)).toBe(true);
  expect(record.state).toBe('delivery');
});

test.each(['unknown', 'source', 'approved', 'failed', 'delivered'] as const)('%s is never classified as a delivery with an elapsed window', (state) => {
  expect(deliveryWindowElapsed(savedMove({ state }), 100_000_000)).toBe(false);
});

test.each([undefined, null, 0, -1, NaN, Infinity])('an unknown, invalid or no-timeout (0) window %s never infers expiry', (timeoutSeconds) => {
  const record = savedMove();
  if (timeoutSeconds === undefined) delete record.timeoutSeconds;
  else record.timeoutSeconds = timeoutSeconds;
  expect(deliveryWindowElapsed(record, 100_000_000)).toBe(false);
});

test.each([NaN, Infinity, 3_601_000.5, -1, 999])('an invalid or backwards clock %s never infers expiry', (now) => {
  expect(deliveryWindowElapsed(savedMove(), now)).toBe(false);
});
