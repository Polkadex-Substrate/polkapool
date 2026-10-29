import { t } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import { STATUS_GATE_ID, currentStatusState, statusGate } from '../../chain/statusGate.ts';
import { useAppServices } from '../../ui/AppServices.tsx';

export function StatusPage({ net, build }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo }) {
  const st = currentStatusState(net);
  const open = statusGate('swap', st, Math.floor(Date.now() / 1000), net);
  const svc = useAppServices();
  const conn = svc?.conn ?? 'connecting';
  const connKey = conn === 'connected' ? 'status.conn.connected' : conn === 'wrong-network' ? 'conn.wrongNetwork' : conn === 'connecting' ? 'conn.connecting' : 'conn.offline';
  return (
    <section className="card" aria-labelledby="status-title">
      <h1 id="status-title">{t('nav.status')}</h1>
      <p role="status">{t(connKey, { endpoint: svc?.session?.endpoint() ?? '' })}</p>
      <p>{t(net.rpc.crossCheck.length === 0 ? 'status.checks.single' : 'status.checks.cross')}</p>
      <p data-status-gate={STATUS_GATE_ID}>{t(open ? 'status.newOps.on' : 'status.newOps.off')}</p>
      <p>{net.label}</p>
      <p>{t('shell.version', { version: build.version, commit: build.commit })}</p>
    </section>
  );
}
