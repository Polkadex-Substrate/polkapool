import type { PolkadexNetworkConfig } from './networks.ts';
import { validateConfig } from './validate.ts';

/** The app and its CSP must use the same public, build-time RPC override. */
export function withRpcOverride(net: Readonly<PolkadexNetworkConfig>, value?: string | null): Readonly<PolkadexNetworkConfig> {
  const endpoint = value?.trim();
  if (!endpoint) return net;
  const next = {
    ...net,
    rpc: {
      endpoints: [endpoint],
      crossCheck: net.rpc.crossCheck.filter((u) => u !== endpoint),
      userSelectable: [endpoint],
    },
  };
  const problems = validateConfig(next);
  if (problems.length) throw new Error(`Invalid VITE_POLKADEX_RPC_URL: use a public wss:// endpoint without credentials or API keys.`);
  if (new URL(endpoint).hash) throw new Error('Invalid VITE_POLKADEX_RPC_URL: fragments are not supported.');
  return next;
}
