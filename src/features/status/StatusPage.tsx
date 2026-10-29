import { t } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import { STATUS_GATE_ID, statusGate } from '../../chain/statusGate.ts';
import type { StatusState } from '../../core/status/statusFile.ts';

export function StatusPage({ net, build }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo }) {
  // M7 replaces this with the fetched and verified status; until the keys
  // exist the state is unverified and the gate fails closed.
  const st: StatusState = { kind: 'unverified', reason: net.status.publicKeys === null ? 'noKeys' : 'notYetRead' };
  const open = statusGate('swap', st, Math.floor(Date.now() / 1000), net);
  return (
    <section className="card" aria-labelledby="status-title">
      <h1 id="status-title">{t('nav.status')}</h1>
      <p>{t('placeholder.status')}</p>
      <p data-status-gate={STATUS_GATE_ID}>{t(open ? 'status.newOps.on' : 'status.newOps.off')}</p>
      <p>{net.label}</p>
      <p>{t('shell.version', { version: build.version, commit: build.commit })}</p>
    </section>
  );
}
