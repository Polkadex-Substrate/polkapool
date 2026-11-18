import { TESTNET } from '../../src/config/networks.ts';

/** Saved records used by the address-copy browser scenarios. */
/**
 * `created` defaults to now: a move in whose reference the fake node does not know opens its
 * reference form once it is older than REFERENCE_UNSEEN_MS (review S2 M4); these scenarios keep it waiting.
 */
export function bridgeAddressFixture(direction: 'in' | 'out', account: string, created = Date.now()) {
  const evm = `0x${'aB'.repeat(20)}`, recipient = direction === 'in' ? account : evm;
  return {
    id: 'copyaddress', network: TESTNET.genesisHash, form: { direction, asset: 'USDT', text: '1', recipient },
    sender: direction === 'in' ? evm : account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: TESTNET.assets.USDT!.assetsPalletId, contract: TESTNET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created, firstBlock: 0, hash: `0x${'ab'.repeat(32)}`, commitment: null, callHex: '0x4800', evmTx: direction === 'in' ? { from: evm, to: TESTNET.bridge!.tokens.USDT, data: '0x4800', value: '0x0' } : null,
    approval: false, state: 'source', timeoutSeconds: 3600,
  };
}

/**
 * The Ethereum reads a saved incoming move still waiting makes on load: the
 * chain id, its receipt, and, with no receipt, the sender's nonce by
 * reference (audit MON-10, DECISIONS 205). Nothing else may be asked.
 */
export const PENDING_ETHEREUM_READS: readonly string[] = ['eth_chainId', 'eth_getTransactionReceipt', 'eth_getTransactionByHash'];

/** The fake Ethereum node's answer that keeps such a move waiting: the right chain, no receipt, a reference it does not know yet. */
export function pendingEthereumAnswer(method: string): string | null {
  if (!PENDING_ETHEREUM_READS.includes(method)) throw new Error(`unexpected Ethereum call ${method}`);
  return method === 'eth_chainId' ? `0x${TESTNET.bridge!.chainId.toString(16)}` : null;
}
