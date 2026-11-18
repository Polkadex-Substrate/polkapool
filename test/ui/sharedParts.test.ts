// UI-19: one connection table, one no-subscribe, one transaction-reference test.
import { expect, test } from 'vitest';
import { connectionCopy } from '../../src/ui/connectionCopy.ts';
import { noSub } from '../../src/ui/noSub.ts';
import { isTxReference } from '../../src/core/tx/reference.ts';

test('connectionCopy pins the 5.1 table row for row', () => {
  const rows = [
    ['connected', 'network.connection.connected', 'status.conn.connected', 'conn.preparing'],
    ['connecting', 'network.connection.connecting', 'conn.connecting', 'conn.connecting'],
    ['reconnecting', 'network.connection.reconnecting', 'conn.offline', 'conn.offline'],
    ['offline', 'network.connection.offline', 'conn.offline', 'conn.offline'],
    ['wrong-network', 'network.connection.wrongNetwork', 'conn.wrongNetwork', 'conn.wrongNetwork'],
  ] as const;
  for (const [conn, badge, status, card] of rows) expect(connectionCopy(conn)).toEqual({ badge, status, card });
  expect(connectionCopy(undefined)).toEqual(connectionCopy('connecting'));
});
test('noSub subscribes to nothing and returns a cleanup', () => {
  const off = noSub(); expect(typeof off).toBe('function'); expect(off()).toBeUndefined();
});
test('isTxReference accepts exactly 0x and 64 hex characters', () => {
  expect(isTxReference(`0x${'aB'.repeat(32)}`)).toBe(true);
  for (const bad of ['', '0x', `0x${'a'.repeat(63)}`, `0x${'a'.repeat(65)}`, `0x${'g'.repeat(64)}`, 'a'.repeat(66), ` 0x${'a'.repeat(64)}`]) expect(isTxReference(bad)).toBe(false);
});
