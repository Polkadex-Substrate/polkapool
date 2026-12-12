import { fileURLToPath } from 'node:url';
import { loadFixture } from './fakeChain.ts';
import { defaultSeed, FakeNode } from './fakeNode.ts';
import { test as base } from './fixtures.ts';

// Unlike the empty storage fixture, this pool has a real quote. Do not
// inject the wallet used by the transaction tests into the disconnected view.
export const test = base.extend<{ node: FakeNode }>({
  node: [async ({ chain }, use) => {
    const fx = loadFixture(fileURLToPath(new URL('../../', import.meta.url)));
    const seed = defaultSeed('0x' + '11'.repeat(32));
    const node = new FakeNode(fx, { seed, blockTimeMs: 0 });
    chain.attach = send => node.connect(send);
    try { await use(node); } finally { node.stop(); }
  }, { auto: true }],
});
