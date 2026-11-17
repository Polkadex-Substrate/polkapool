import { TESTNET } from '../../src/config/networks.ts';

/** Saved records used by the address-copy browser scenarios. */
export function bridgeAddressFixture(direction: 'in' | 'out', account: string) {
  const evm = `0x${'aB'.repeat(20)}`, recipient = direction === 'in' ? account : evm;
  return {
    id: 'copyaddress', network: TESTNET.genesisHash, form: { direction, asset: 'USDT', text: '1', recipient },
    sender: direction === 'in' ? evm : account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: TESTNET.assets.USDT!.assetsPalletId, contract: TESTNET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: `0x${'ab'.repeat(32)}`, commitment: null, callHex: '0x4800', evmTx: direction === 'in' ? { from: evm, to: TESTNET.bridge!.tokens.USDT, data: '0x4800', value: '0x0' } : null,
    approval: false, state: 'source', timeoutSeconds: 3600,
  };
}
