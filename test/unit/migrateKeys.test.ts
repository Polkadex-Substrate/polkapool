import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { legacyKeyPairs, migrateLegacyKeys, type MigratableStorage } from '../../src/core/storage/migrateKeys.ts';
import { activityKey } from '../../src/core/activity/activity.ts';
import { WALLET_KEYS } from '../../src/wallets/session.ts';
import { browserFactories } from '../../src/ui/factories.ts';

function mem(init: Record<string, string> = {}): MigratableStorage & { m: Map<string, string> } {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } };
}

describe('moving saved data from the pre-rename keys (2026-10-29)', () => {
  it('the new names are exactly the keys the app writes today', () => {
    const news = legacyKeyPairs().map(([, n]) => n);
    expect(news).toContain(activityKey('polkadex'));
    expect(news).toContain(activityKey('polkadex-testnet'));
    for (const k of Object.values(WALLET_KEYS)) expect(news).toContain(k);
    expect(news).toContain('polkapool:v1:polkadex-testnet:reference');
    expect(news).toContain('polkapool:v1:polkadex:reference');
    expect(news).toHaveLength(8);
    for (const [o, n] of legacyKeyPairs()) { expect(o.startsWith('pdex-swap:')).toBe(true); expect(n.startsWith('polkapool:')).toBe(true); }
  });

  it('copies the Activity history and wallet choice to the new keys and deletes the old ones', () => {
    const history = JSON.stringify([{ v: 1, id: 'ab'.repeat(8) }]);
    const s = mem({
      'pdex-swap:v1:polkadex-testnet:activity': history,
      'pdex-swap:v1:polkadex-testnet:reference': '{"number":5}',
      'pdex-swap:wallet:address': 'esABC',
      'pdex-swap:wallet:source': 'talisman',
      'pdex-swap:wallet:lastUsed': 'esABC',
      'pdex-swap:wallet:disconnected': '1',
    });
    expect(migrateLegacyKeys(s)).toBe(6);
    expect(s.getItem(activityKey('polkadex-testnet'))).toBe(history);
    expect(s.getItem(WALLET_KEYS.address)).toBe('esABC');
    expect(s.getItem(WALLET_KEYS.disconnected)).toBe('1');
    expect(s.getItem('polkapool:v1:polkadex-testnet:reference')).toBe('{"number":5}');
    expect([...s.m.keys()].filter((k) => k.startsWith('pdex-swap'))).toEqual([]);
  });

  it('is idempotent: a second run moves nothing and changes nothing', () => {
    const s = mem({ 'pdex-swap:v1:polkadex-testnet:activity': '[]' });
    expect(migrateLegacyKeys(s)).toBe(1);
    const snapshot = JSON.stringify([...s.m.entries()]);
    expect(migrateLegacyKeys(s)).toBe(0);
    expect(JSON.stringify([...s.m.entries()])).toBe(snapshot);
  });

  it('never overwrites a value already saved under the new name, and still removes the old key', () => {
    const s = mem({ 'pdex-swap:v1:polkadex-testnet:activity': '["old"]', [activityKey('polkadex-testnet')]: '["new"]' });
    expect(migrateLegacyKeys(s)).toBe(0);
    expect(s.getItem(activityKey('polkadex-testnet'))).toBe('["new"]');
    expect(s.getItem('pdex-swap:v1:polkadex-testnet:activity')).toBeNull();
  });

  it('does nothing on a fresh browser, and never touches other keys', () => {
    const s = mem({ unrelated: 'x', 'other-app:v1': 'y' });
    expect(migrateLegacyKeys(s)).toBe(0);
    expect([...s.m.entries()]).toEqual([['unrelated', 'x'], ['other-app:v1', 'y']]);
  });

  it('storage failures are values: no storage, a throwing read, a throwing write leave the old key in place', () => {
    expect(migrateLegacyKeys(null)).toBe(0);
    const throwing: MigratableStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
    expect(migrateLegacyKeys(throwing)).toBe(0);
    const full = mem({ 'pdex-swap:v1:polkadex-testnet:activity': '[]' });
    full.setItem = () => { throw new Error('quota'); };
    expect(migrateLegacyKeys(full)).toBe(0);
    expect(full.getItem('pdex-swap:v1:polkadex-testnet:activity')).toBe('[]');
  });

  it('keeps the old key when the copy cannot be read back', () => {
    const s = mem({ 'pdex-swap:v1:polkadex-testnet:activity': '[1]' });
    s.setItem = () => { /* silently drops the write */ };
    expect(migrateLegacyKeys(s)).toBe(0);
    expect(s.getItem('pdex-swap:v1:polkadex-testnet:activity')).toBe('[1]');
  });
});

describe('the browser wiring runs the move before anything reads storage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('browserFactories() hands out storage that already holds the migrated history', () => {
    const s = mem({ 'pdex-swap:v1:polkadex-testnet:activity': '["kept"]', 'pdex-swap:wallet:address': 'esABC' });
    vi.stubGlobal('localStorage', s);
    const f = browserFactories();
    expect(f.storage?.getItem(activityKey('polkadex-testnet'))).toBe('["kept"]');
    expect(f.storage?.getItem(WALLET_KEYS.address)).toBe('esABC');
    expect(s.getItem('pdex-swap:v1:polkadex-testnet:activity')).toBeNull();
  });
});

describe('rename guard: the old storage prefix is written nowhere but migrateKeys.ts', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
  it('no other source file mentions the pdex-swap prefix', () => {
    const offenders = [...files('src'), 'index.html']
      .filter((f) => !f.endsWith('src/core/storage/migrateKeys.ts'))
      .filter((f) => readFileSync(f, 'utf8').includes('pdex-swap'));
    expect(offenders).toEqual([]);
  });
});
