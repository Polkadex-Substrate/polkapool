// The spoken (accessible) name of the network indicator link in the top bar.
// It starts with the visible text (badge and state word, WCAG 2.5.3) and then
// adds the network and the purpose. When the network label equals the badge
// (mainnet: "Polkadex" and "Polkadex") the network segment would only repeat
// the word, so it is left out.
import { t } from '../copy/en.ts';

export function connectionName(badge: string, status: string, network: string): string {
  return t(network === badge ? 'network.connection.details.short' : 'network.connection.details', { badge, status, network });
}
