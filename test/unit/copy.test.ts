// The copy file: one entry per line (so the bash guard sees every string),
// none of the banned words (same rules as scripts/guards/banned-words.sh), and
// variables filled by t().

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { BANNED_WORDS, BANNED_WORDS_EXACT_CASE, COPY, hasCopy, t } from '../../src/copy/en.ts';

const source = readFileSync(new URL('../../src/copy/en.ts', import.meta.url), 'utf8').split('\n');
const ENTRY = /^\s*'([^']+)':\s*(['"])(.*)\2,\s*(\/\/\s*banned-ok:\s*([^(]*).*)?$/;

function wholeWord(hay: string, needle: string): boolean {
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) return false;
    const before = i === 0 ? '' : hay[i - 1]!;
    const after = hay[i + needle.length] ?? '';
    if (!/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after)) return true;
    from = i + 1;
  }
}

describe('copy file format', () => {
  test('every COPY entry is on its own line, as the guard expects', () => {
    const begin = source.findIndex((l) => l.includes('COPY-BEGIN'));
    const end = source.findIndex((l) => l.includes('COPY-END'));
    const keys = source.slice(begin, end).map((l) => ENTRY.exec(l)?.[1]).filter(Boolean);
    expect(keys.sort()).toEqual(Object.keys(COPY).sort());
  });
  test('banned lists are non-empty and cover the PRD glossary headwords', () => {
    for (const w of ['slippage', 'price impact', 'bridge', 'relayer', 'extrinsic', 'gas', 'existential deposit', 'finalized', 'sign', 'guaranteed', 'refundable', 'apy']) {
      expect(BANNED_WORDS).toContain(w);
    }
    expect(BANNED_WORDS_EXACT_CASE).toEqual(['ED', 'SCALE']);
  });
});

describe('no banned words in user copy', () => {
  const begin = source.findIndex((l) => l.includes('COPY-BEGIN'));
  const end = source.findIndex((l) => l.includes('COPY-END'));
  const entries = source.slice(begin, end).map((l) => ENTRY.exec(l)).filter((m): m is RegExpExecArray => !!m);
  test.each(entries.map((m) => [m[1]!, m]))('%s', (_key, m) => {
    const text = m[3]!;
    const allowed = (m[5] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const hits = [
      ...BANNED_WORDS.filter((w) => !allowed.includes(w) && wholeWord(text.toLowerCase(), w)),
      ...BANNED_WORDS_EXACT_CASE.filter((w) => !allowed.includes(w.toLowerCase()) && wholeWord(text, w)),
    ];
    expect(hits).toEqual([]);
  });
  test('the matcher itself: whole words only', () => {
    expect(wholeWord('a bridge here', 'bridge')).toBe(true);
    expect(wholeWord('bridged', 'bridge')).toBe(false);
    expect(wholeWord('locked funds', 'lock')).toBe(false);
    expect(wholeWord('the ED', 'ED')).toBe(true);
  });
});

describe('t()', () => {
  test('fills variables and leaves unknown ones visible', () => {
    expect(t('err.overflow.second', { limit: '100 PDEX' })).toBe('Swap at most 100 PDEX at a time.');
    expect(t('err.overflow.second')).toBe('Swap at most {limit} at a time.');
    expect(hasCopy('nav.swap')).toBe(true);
    expect(hasCopy('nope')).toBe(false);
  });
});

describe('every copy key the code names exists (no raw keys or braces on screen)', () => {
  const files = ['src/core/swap/preflight.ts', 'src/core/swap/txView.ts', 'src/core/errors/polkadexErrors.ts', 'src/features/swap/controller.ts',
    'src/features/swap/SwapPage.tsx', 'src/features/swap/ReviewSheet.tsx', 'src/features/swap/TxTracker.tsx', 'src/ui/WalletMenu.tsx',
    'src/features/swap/view.ts', 'src/App.tsx', 'src/features/pool/PoolPage.tsx', 'src/features/help/HelpPage.tsx',
    'src/features/activity/ActivityPage.tsx', 'src/features/status/StatusPage.tsx', 'src/core/activity/activity.ts',
    'src/core/pool/preflight.ts', 'src/features/pool/controller.ts', 'src/features/pool/view.ts', 'src/features/pool/PoolReviewSheet.tsx',
    'src/features/pool/PoolTxTracker.tsx', 'src/ui/TxProgress.tsx', 'src/ui/TradeSupport.tsx'];
  const KEY = /'((?:conn|swap|err|quote|status|shell|amount|wallet|preflight|protection|value|tx|activity|details|network|nav|help|pool|trade)\.[A-Za-z0-9_.]+)'/g;
  test.each(files)('%s', (f) => {
    const text = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    const keys = [...text.matchAll(KEY)].map((m) => m[1]!).filter((k) => !k.startsWith('wallet.Rejected') && !/^pool\.[A-Z]/.test(k)); // pool.Dropped and the like are transaction-pool failure codes, not copy
    const missing = keys.filter((k) => !hasCopy(k));
    expect(missing).toEqual([]);
  });
  test('wallet error codes and amount labels built at run time exist', () => {
    for (const code of ['rejected', 'noAccounts', 'failed', 'noExtension']) expect(hasCopy(`wallet.error.${code}`)).toBe(true);
    for (const k of ['in', 'out', 'outMin', 'inMax', 'inActual', 'outActual', 'fee', 'feePaid', 'pdex', 'usdt', 'pdexMin', 'usdtMin', 'shares', 'pdexActual', 'usdtActual', 'sharesActual']) expect(hasCopy(`details.amount.${k}`)).toBe(true);
  });
  test('tKey falls back to a line that claims nothing about a fee for an unknown key (UI-8)', async () => {
    const { tKey } = await import('../../src/copy/en.ts');
    expect(tKey('nope.nope')).toBe(COPY['err.noMessage']);
    expect(tKey('nope.nope')).not.toMatch(/fee/i);
    expect(tKey('nope.nope', {}, 'move.unavailable')).toBe(COPY['move.unavailable']);
    expect(tKey('swap.balance', { amount: '1 PDEX' })).toBe('In your wallet: 1 PDEX');
    expect(COPY['err.unexpected.main']).toBe('This did not go through. Nothing changed except the network fee.');
  });
});

describe('names and limits come from config, never from literals (UI-14)', () => {
  const FORBIDDEN = ['Sepolia', 'testnet', '5%', '1 PDEX', '0.3%', '394', 'get funds back'];
  const ALLOW: Record<string, string[]> = {};
  test.each(FORBIDDEN)('no copy key carries the literal %s', (word) => {
    const hits = Object.entries(COPY).filter(([k, v]) => v.includes(word) && !(ALLOW[k] ?? []).includes(word)).map(([k]) => k);
    expect(hits).toEqual([]);
  });
  test('"in Settings" appears only in settings keys', () => {
    expect(Object.entries(COPY).filter(([k, v]) => v.includes('in Settings') && !/settings/i.test(k)).map(([k]) => k)).toEqual([]);
  });
});
