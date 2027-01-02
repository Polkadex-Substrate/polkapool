// The whole accessible name of the connection indicator, built from the app's own
// wording (src/ui/connectionName.ts) and anchored at both ends. No Playwright import,
// so test/unit can prove it.
import { connectionName } from '../../src/ui/connectionName.ts';

export function connectionPattern(badge: string | null, status: string, network: string): RegExp {
  const escaped = connectionName(badge, status, network).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`);
}
