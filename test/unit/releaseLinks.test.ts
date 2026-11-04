// The release links on the Status and Help pages come from config (FR-C2, FR-C4).
import { describe, expect, test } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';

describe('release links in config', () => {
  test('placeholders: nothing is published yet, on either network', () => {
    for (const n of [TESTNET, MAINNET]) expect(n.release).toEqual({ notesUrl: null, publishUrl: null });
  });
  test('the testnet config stays valid with them', () => {
    expect(validateConfig(TESTNET).filter((p) => /release/.test(p))).toEqual([]);
  });
  test.each([
    [{ notesUrl: 'https://example.org/notes', publishUrl: 'https://example.org/releases' }, []],
    [{ notesUrl: 'http://example.org/notes', publishUrl: null }, [/release.notesUrl/]],
    [{ notesUrl: null, publishUrl: 'not a url' }, [/release.publishUrl/]],
    [{ notesUrl: 'javascript:alert(1)', publishUrl: null }, [/release.notesUrl/]],
  ] as const)('%j', (release, expected) => {
    const problems = validateConfig({ ...TESTNET, release }).filter((p) => /release/.test(p));
    expect(problems).toHaveLength(expected.length);
    expected.forEach((re, i) => expect(problems[i]).toMatch(re));
  });
});
