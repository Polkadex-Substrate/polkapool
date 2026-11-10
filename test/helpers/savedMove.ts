import type { MoveRecord } from '../../src/features/bridge/controller.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, COMMITMENT, ETH, TX, usdtRoute } from './moveSetup.ts';

export function savedMove(patch: Partial<MoveRecord> = {}): MoveRecord {
  return {
    id: 'savedmove', network: TESTNET.genesisHash!, form: { direction: 'out', asset: 'USDT', text: '1', recipient: ETH },
    sender: ALICE, recipient: ETH, amount: '1000000', received: '999900', route: usdtRoute,
    created: 1000, firstBlock: 10, hash: TX, commitment: COMMITMENT, callHex: '0x4800',
    evmTx: null, approval: false, state: 'delivery', timeoutSeconds: 3600, ...patch,
  };
}
