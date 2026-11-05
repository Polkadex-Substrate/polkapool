// The only dynamic imports of Ethereum wallet and bridge code (FR-W2): the
// Move screen and the controller with the Ethereum reader. They are fields of
// one object so a test can fail or watch a load. scripts/guards/swap-first-load.sh
// proves nothing else in the app reaches those modules by a static import.
export const loaders = {
  /** The Move and route screen (and with it the EIP-6963 wallet discovery). */
  screen: () => import('./BridgeSwap.tsx'),
  /** The Move controller and the Ethereum JSON-RPC reader it drives. */
  controller: async () => {
    const [c, e] = await Promise.all([import('./controller.ts'), import('../../bridge/evm.ts')]);
    return { MoveController: c.MoveController, EvmBridge: e.EvmBridge, publicRpc: e.publicRpc };
  },
};
export type MoveModules = Awaited<ReturnType<typeof loaders.controller>>;
