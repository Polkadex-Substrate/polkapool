// The spoken (accessible) name of the network indicator link in the top bar.
// It starts with the visible text (badge and state word, WCAG 2.5.3) and then
// adds the network and the purpose. When the network label equals the badge
// (mainnet: "Polkadex" and "Polkadex") the network segment would only repeat
// the word, so it is left out.
import { t } from '../copy/en.ts';

// While the test network notice is on the page the badge is not shown, so it is not spoken either (#541).
export function connectionName(badge: string | null, status: string, network: string): string {
  if (badge === null) return t('network.connection.details.plain', { status, network });
  return t(network === badge ? 'network.connection.details.short' : 'network.connection.details', { badge, status, network });
}
