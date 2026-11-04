// The e2e wallet (not written yet: red).
import type { SignerPayloadJSON, SignerResult } from '@polkadot/types/types';
import type { ChainFixture } from './fakeChain.ts';

export const TEST_SIGNER_MARKER = 'POLKAPOOL_TEST_SIGNER';
export const E2E_WALLET_URI = '//POLKAPOOL_TEST_SIGNER_E2E_WALLET';
export const E2E_ACCOUNT_NAME = 'E2E test account';
export const SIGN_BRIDGE = '__polkapoolE2eSign';
export const EXTENSION_KEY = 'polkadot-js';
export interface E2eWallet { address: string; publicKey: string; readonly signed: SignerPayloadJSON[]; signPayload(payload: SignerPayloadJSON): SignerResult }
export interface InjectArgs { address: string; name: string; bridge: string; key: string }
export async function e2eWallet(_fx: ChainFixture): Promise<E2eWallet> { throw new Error('e2e wallet: not implemented'); }
export function injectWallet(_arg: InjectArgs): void { throw new Error('e2e wallet: not implemented'); }
