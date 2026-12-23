import type { PolkadexNetworkConfig } from '../config/networks.ts';
import { isTxReference } from '../core/tx/reference.ts';

// Links to the Polkadex explorer of the network in use (#123). The templates come from that network's own
// config, so a testnet record can never open a mainnet page. A template that names {block} gets a link only
// when the caller knows the final block: the explorer cannot find a transaction by its hash alone.

type Net = Pick<PolkadexNetworkConfig, 'explorer'>;

export function polkadexTxUrl(net: Net, hash: string | null | undefined, finalBlock?: number): string | null {
  const template = net.explorer.extrinsicUrl;
  if (!template || !hash || !isTxReference(hash)) return null;
  if (template.includes('{block}') && finalBlock === undefined) return null;
  return template.replace('{block}', String(finalBlock)).replace('{hash}', hash);
}

export function polkadexAccountUrl(net: Net, address: string): string | null {
  return net.explorer.accountUrl?.replace('{address}', encodeURIComponent(address)) ?? null;
}
