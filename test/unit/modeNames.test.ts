// Decision #293 names the controls. The approved Status image still describes
// what users can do in a sentence, without naming a mode (decision 289).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { sharePages } from '../../src/ui/shareLinks.ts';

const formerLabel = /Across networks|[Cc]ross-chain/;

describe('mode names (#225)', () => {
  test('the switch, help, active route and Activity agree', () => {
    expect(COPY['move.local']).toBe('On Polkadex');
    expect(COPY['move.across']).toBe('Other Networks');
    expect(COPY['move.title']).toBe('Move tokens between networks'); // the card says what it does (#540)
    expect(COPY['move.historyTitle']).toBe('Moves to and from other networks');
    expect(COPY['route.current']).toContain(COPY['move.across']);
    expect(COPY['route.current']).toContain('Check your current swap or transfer');
    expect(COPY['route.current']).toContain('You cannot pick a new route yet.');
    expect(t('help.usdtBack', { direction: 'from A to B' })).toContain(COPY['move.across']);
  });

  test('retired labels stay out of the app and browser scenarios', () => {
    for (const [key, value] of Object.entries(COPY)) expect(value, key).not.toMatch(formerLabel);
    const root = new URL('../../e2e/', import.meta.url);
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (/\.tsx?$/.test(file)) expect(readFileSync(new URL(file, root), 'utf8'), file).not.toMatch(formerLabel);
    }
  });

  test.each([TESTNET, MAINNET])('share pages keep tab names on $id', (net) => {
    const pages = sharePages(net);
    for (const page of pages) {
      expect([page.title, page.description, page.imageAlt].join(' '), page.file).not.toMatch(formerLabel);
    }
    expect(pages.find((page) => page.path === '/swap')?.title).toBe(net.isTestnet ? 'Swap | Polkapool (test network)' : 'Swap | Polkapool');
  });
});
