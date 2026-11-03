import { expect, test, vi } from 'vitest';
import { statusVerifier } from '../../src/chain/statusVerify.ts';
const signatureVerify = vi.hoisted(() => vi.fn());
vi.mock('@polkadot/util-crypto', () => ({ cryptoWaitReady: async () => true, signatureVerify }));
test('signature adapter accepts only verified sr25519 and ed25519 signatures and contains SDK exceptions', async () => {
  const check = await statusVerifier();
  for (const crypto of ['sr25519', 'ed25519', 'ecdsa']) { signatureVerify.mockReturnValue({ isValid: true, crypto }); expect(check(new Uint8Array(), 'sig', 'key')).toBe(crypto !== 'ecdsa'); }
  signatureVerify.mockImplementation(() => { throw new Error('unavailable'); }); expect(check(new Uint8Array(), 'sig', 'key')).toBe(false);
});
