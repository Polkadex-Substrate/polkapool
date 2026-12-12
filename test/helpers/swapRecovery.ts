import type { SwapSnapshot } from '../../src/features/swap/controller.ts';
import type { MoveController } from '../../src/features/bridge/controller.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { ALICE, ETH, TX } from './moveSetup.ts';

export const savedJourney = (hash: string | null = TX) => ({ network: TESTNET.genesisHash,
  checkpoint: { id: 'local1', account: ALICE, from: 'PDEX' as const, to: 'USDT' as const, callHex: '0x2e00', hash, firstBlock: 10 },
  form: { direction: 'out' as const, asset: 'USDT' as const, text: '1', recipient: ETH } });

export function observeCheckpoint(c: MoveController, hash: string | null = TX) {
  c.setWorkspace({ stage: 'localOut', outAsset: 'USDT' });
  c.observeSwap({ head: { number: 10 }, tx: { staged: true, from: 'PDEX', to: 'USDT', plan: {}, record: {
    id: 'local1', account: ALICE, legs: [{ ...(hash ? { txHash: hash } : {}), sentBlock: 10 }],
  } } } as unknown as SwapSnapshot);
}
