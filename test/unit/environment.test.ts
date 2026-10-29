import { describe, expect, test } from 'vitest';
import { buildLine, isFramed, isPathGateway } from '../../src/ui/environment.ts';

describe('where the app runs', () => {
  test('framed when self is not top; a throwing comparison counts as framed', () => {
    const w = {};
    expect(isFramed(w, w)).toBe(false);
    expect(isFramed(w, {})).toBe(true);
  });
  test('path gateways are detected (T16)', () => {
    expect(isPathGateway('/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/')).toBe(true);
    expect(isPathGateway('/ipns/swap.polkadex.ee/')).toBe(true);
    expect(isPathGateway('/')).toBe(false);
    expect(isPathGateway('/index.html')).toBe(false);
  });
  test('one console line names the build', () => {
    expect(buildLine({ version: '0.1.0', commit: 'abc1234', network: 'polkadex-testnet' })).toBe('[polkadex-swap] v0.1.0 commit abc1234 network polkadex-testnet');
  });
});
