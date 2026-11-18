import { TESTNET as NET } from '../../src/config/networks.ts';

export const ACTIVITY_FILTER_HASH = `0x${'ab'.repeat(32)}`;
// The route names the pinned testnet USDT token, as a real record does (review S1 L2).
// This app's own saved final states are kept after a reload (audit MON-8): the
// move in progress is pending, the delivery and the approval completed, the swap stopped.
export const BRIDGE_STATUS_COUNTS = [['pending', '1'], ['completed', '2'], ['stopped', '1']] as const;

/** Browser records before the production history readers normalize reload state. */
export function activityFilterFixture(account: string, pools = false, bridgeActions = false) {
  const recipient = `0x${'11'.repeat(20)}`;
  const move = { id: 'filtermove', network: NET.genesisHash, form: { direction: 'out', asset: 'USDT', text: '1', recipient },
    sender: account, recipient, amount: '1000000', received: '1000000',
    route: { asset: 'USDT', assetId: NET.assets.USDT!.assetsPalletId, contract: NET.bridge!.tokens.USDT, localDecimals: 6, evmDecimals: 6, tokenFee: '0', collector: account, spec: 394 },
    created: 1000, firstBlock: 0, hash: ACTIVITY_FILTER_HASH, commitment: null, callHex: '0x4800', evmTx: null, approval: false, state: 'source', timeoutSeconds: 3600 };
  const local = { v: 1, id: 'abcd1234', network: NET.id, account, kind: 'swap', createdMs: 1000, updatedMs: 1000,
    state: 'failed', legs: [{ chain: 'polkadex', kind: 'swap', state: 'failed' }],
    amounts: { in: '1000000000000', outMin: '1000000' }, pair: { from: 'PDEX', to: 'USDT', kind: 'exactIn' }, appCommit: 'test', supportCode: '0xabcd1234' };
  const records = [local, ...(pools ? ['poolAdd', 'poolRemove'].map((kind, i) => ({ ...local,
    id: i === 0 ? 'dddd1111' : 'eeee2222', kind, pair: undefined,
    legs: [{ chain: 'polkadex', kind, state: 'failed' }],
    amounts: { pdex: '1000000000000', usdt: '1000000', pdexMin: '1', usdtMin: '1', shares: '10' },
    supportCode: i === 0 ? '0xdddd1111' : '0xeeee2222',
  })) : [])];
  const incoming = { ...move, id: 'incoming', sender: recipient, recipient: account, hash: `0x${'cd'.repeat(32)}`,
    form: { ...move.form, direction: 'in', recipient: account }, state: 'delivered',
    evmTx: { from: recipient, to: NET.bridge!.tokens.USDT, data: move.callHex, value: '0x0' } };
  const approval = { ...incoming, id: 'approval', hash: `0x${'ef'.repeat(32)}`, approval: true, state: 'approved', timeoutSeconds: null };
  const moves = bridgeActions ? [move, incoming, approval] : [move];
  return { move, records, moves };
}
