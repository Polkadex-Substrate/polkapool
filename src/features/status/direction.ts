// The state of one move direction as Status shows it, read from the services in one place so Help
// (UI-9) can name the same state with the same function and never disagree.
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import { currentStatusState, statusGate } from '../../chain/statusGate.ts';
import { directionView, type DirectionView } from '../../core/status/view.ts';
import type { AppServicesValue } from '../../ui/AppServices.tsx';

export function moveDirection(net: Readonly<PolkadexNetworkConfig>, svc: AppServicesValue | null, feature: 'moveIn' | 'moveOut'): DirectionView {
  const st = svc?.status?.getSnapshot() ?? currentStatusState(net);
  const allowed = svc?.status ? svc.status.allows(feature) : statusGate(feature, st, Math.floor(Date.now() / 1000), net);
  return directionView({
    configured: net.bridge !== null, flag: net.features[feature], capable: svc?.session ? !!svc.session.bridge?.ready() : null,
    allowed, status: st, feature,
  });
}
