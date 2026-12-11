// Each link-preview image in og/ still shows what the copy says (review of #199, DECISIONS 289). The images are
// drawn outside the repository (render.py with the design sources, DECISIONS 285), so a change to a tab's name or
// line, the badge, the host or the picture the alt text names would otherwise ship an image that says something
// else. test/helpers/ogImages.ts pins each image's sha256 next to the text it shows; this test fails when the bytes
// or the copy move without the other, and says which image to draw again.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { imageText, ogImageSource, shareTabs } from '../../src/ui/shareLinks.ts';
import { DRAWN } from '../helpers/ogImages.ts';

const root = new URL('../../', import.meta.url);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const NETS = [['testnet', TESTNET], ['mainnet', MAINNET]] as const;
const CASES = NETS.flatMap(([folder, net]) => shareTabs(net).map((tab) => [folder, tab, net] as const));

describe('the preview images and the copy they show', () => {
  test.each(NETS)('og/%s holds one drawn image per share tab of the network and nothing else', (folder, net) => {
    const tabs = shareTabs(net).map(String).sort();
    expect(readdirSync(new URL(`og/${folder}/`, root)).sort()).toEqual(tabs.map((tab) => `${tab}.png`));
    expect(Object.keys(DRAWN[folder]).sort()).toEqual(tabs);
  });

  test.each(CASES)('og/%s/%s.png is the image drawn, and the copy still says what it shows', (folder, tab, net) => {
    const drawn = DRAWN[folder][tab]!;
    const file = ogImageSource(net, tab);
    expect(sha(readFileSync(new URL(file, root))), `${file} is not the image pinned in test/helpers/ogImages.ts: pin its sha256 with the text it shows`).toBe(drawn.sha256);
    expect(imageText(net, tab), `the copy no longer says what ${file} shows: draw it again (render.py, design/polkapool-og) and pin it, or keep the copy`).toEqual(drawn.text);
  });

  test('a copy change that an image shows fails the check until the image is drawn again', async () => {
    vi.resetModules();
    vi.doMock('../../src/copy/en.ts', async (original) => {
      const m = await original<typeof import('../../src/copy/en.ts')>();
      return { ...m, t: (key: Parameters<typeof m.t>[0], vars?: Parameters<typeof m.t>[1]) => (key === 'pool.intro' ? 'Pool your tokens.' : m.t(key, vars)) };
    });
    try {
      const { imageText: changed } = await import('../../src/ui/shareLinks.ts');
      expect(changed(TESTNET, 'pool')).toEqual({ ...DRAWN.testnet.pool!.text, line: 'Pool your tokens.' });
      expect(changed(MAINNET, 'pool')).not.toEqual(DRAWN.mainnet.pool!.text);
      expect(changed(TESTNET, 'swap')).toEqual(DRAWN.testnet.swap!.text);
    } finally { vi.doUnmock('../../src/copy/en.ts'); vi.resetModules(); }
  });
});
