// The e2e wallet: an injected Polkadex extension (window.injectedWeb3) whose
// signer forwards each request to a key held in the TEST PROCESS, never in the
// page and never in any build. The key is derived from the public development
// phrase with a junction that carries the test-signer marker, so if this file
// (or the string) ever reached src/ or dist/, guard no-test-signer would fail
// the build (test/e2eSupport proves it with this very file bundled into a
// planted dist). Only e2e/ and test/e2eSupport import it.
import { Keyring } from '@polkadot/keyring';
import type { KeyringPair } from '@polkadot/keyring/types';
import { Metadata, TypeRegistry, GenericExtrinsic } from '@polkadot/types';
import type { SignerPayloadJSON, SignerResult } from '@polkadot/types/types';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import type { ChainFixture } from './fakeChain.ts';
import { installPolkadotFixes } from '../../src/chain/txExtensions.ts';

/** The marker guard no-test-signer looks for in src/ and dist/. */
export const TEST_SIGNER_MARKER = 'POLKAPOOL_TEST_SIGNER';
/** Development phrase plus a hard junction: a throwaway key no real account uses. */
export const E2E_WALLET_URI = '//POLKAPOOL_TEST_SIGNER_E2E_WALLET';
export const E2E_ACCOUNT_NAME = 'E2E test account';
/** The window function the page calls to reach the signer (page.exposeFunction). */
export const SIGN_BRIDGE = '__polkapoolE2eSign';
/** The extension key the wallet is injected under (labelled "polkadot.js" by the app). */
export const EXTENSION_KEY = 'polkadot-js';

export interface E2eWallet {
  address: string;
  publicKey: string;
  /** Every payload signed, in order. */
  readonly signed: SignerPayloadJSON[];
  /** The extension's signPayload: the signature, and the signed transaction too with returnsSignedTransaction. */
  signPayload(payload: SignerPayloadJSON): SignerResult;
  /**
   * Signs the payload with `change` applied and also hands back the signed
   * transaction, as a wallet that builds its own does; no change is a faithful wallet.
   */
  signTransaction(payload: SignerPayloadJSON, change?: Partial<SignerPayloadJSON>): SignerResult;
}

export interface WalletOptions {
  /** Every signPayload also hands back the signed transaction, as wallets that build it themselves do (test gap 2). */
  returnsSignedTransaction?: boolean;
}

export async function e2eWallet(fx: ChainFixture, o: WalletOptions = {}): Promise<E2eWallet> {
  await cryptoWaitReady();
  installPolkadotFixes({ TypeRegistry, GenericExtrinsic });
  const pair: KeyringPair = new Keyring({ type: 'sr25519', ss58Format: 88 }).addFromUri(E2E_WALLET_URI);
  const registry = new TypeRegistry();
  registry.setMetadata(new Metadata(registry, (fx.metadataAtVersion['16'] ?? fx.metadataAtVersion['15'] ?? fx.metadata) as `0x${string}`));
  const signed: SignerPayloadJSON[] = [];
  let id = 0;
  const sign = (payload: SignerPayloadJSON): SignerResult => {
    if (payload.address !== pair.address) throw new Error(`e2e wallet holds ${pair.address}, was asked to sign for ${payload.address}`);
    signed.push(payload);
    registry.setSignedExtensions(payload.signedExtensions);
    const { signature } = registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair);
    id += 1;
    return { id, signature };
  };
  const signTransaction = (payload: SignerPayloadJSON, change: Partial<SignerPayloadJSON> = {}): SignerResult => {
    const asked = { ...payload, ...change };
    const result = sign(asked);
    const tx = registry.createType('Extrinsic', registry.createType('Call', asked.method), { version: asked.version });
    tx.addSignature(asked.address, result.signature, asked as never);
    return { ...result, signedTransaction: tx.toHex() };
  };
  return {
    address: pair.address,
    publicKey: u8aToHex(pair.publicKey),
    signed,
    signPayload: (payload) => (o.returnsSignedTransaction ? signTransaction(payload) : sign(payload)),
    signTransaction,
  };
}

export interface InjectArgs { address: string; name: string; bridge: string; key: string }

/**
 * Runs in the page before the app (page.addInitScript): self-contained, no
 * imports and no outer variables, because Playwright sends its source text.
 * Adds one extension with one account; its signer calls the bridge.
 */
export function injectWallet(arg: InjectArgs): void {
  const w = window as unknown as Record<string, unknown>;
  const list = [{ address: arg.address, name: arg.name, type: 'sr25519' }];
  const extension = {
    accounts: {
      get: async () => list,
      subscribe: (cb: (a: typeof list) => void) => { cb(list); return () => {}; },
    },
    signer: {
      signPayload: async (payload: unknown) => (w[arg.bridge] as (p: unknown) => Promise<unknown>)(payload),
    },
  };
  const existing = (w.injectedWeb3 ?? {}) as Record<string, unknown>;
  w.injectedWeb3 = { ...existing, [arg.key]: { version: 'e2e', enable: async () => extension } };
}
