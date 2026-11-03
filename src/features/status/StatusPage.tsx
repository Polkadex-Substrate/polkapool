import { t } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import { STATUS_GATE_ID, currentStatusState, statusGate } from '../../chain/statusGate.ts';
import { useAppServices } from '../../ui/AppServices.tsx';
import { useEffect, useState } from 'react';
import { releaseView, type ReleaseInfo, type ReleaseLoader } from '../../core/release/manifest.ts';

const noRelease: ReleaseLoader = async () => null;

export function StatusPage({ net, build, loadRelease }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo; loadRelease?: ReleaseLoader }) {
  const svc = useAppServices();
  const loader = loadRelease ?? svc?.factories.loadRelease ?? noRelease;
  const [release, setRelease] = useState<ReleaseInfo | null | undefined>(undefined);
  useEffect(() => {
    const ac = new AbortController();
    void loader(ac.signal).then((r) => { if (!ac.signal.aborted) setRelease(r); });
    return () => ac.abort();
  }, [loader]);
  const rv = releaseView(release, build.commit, build.network);
  const st = svc?.status?.getSnapshot() ?? currentStatusState(net);
  const open = svc?.status ? svc.status.allows('swap') : statusGate('swap', st, Math.floor(Date.now() / 1000), net);
  const conn = svc?.conn ?? 'connecting';
  const connKey = conn === 'connected' ? 'status.conn.connected' : conn === 'wrong-network' ? 'conn.wrongNetwork' : conn === 'connecting' ? 'conn.connecting' : 'conn.offline';
  // Words carry every state; the dot only repeats them (never colour alone).
  const connTone = conn === 'connected' ? 'ok' : conn === 'connecting' ? 'wait' : 'bad';
  return (
    <section className="card page-card" aria-labelledby="status-title">
      <h1 id="status-title" className="card-title">{t('nav.status')}</h1>
      <dl className="status-list">
        <div className="status-row">
          <dt>{t('status.row.connection')}</dt>
          <dd role="status"><span className={`dot dot-${connTone}`} aria-hidden="true" />{t(connKey, { endpoint: svc?.session?.endpoint() ?? '' })}</dd>
        </div>
        <div className="status-row">
          <dt>{t('status.row.endpoint')}</dt>
          <dd className="mono">{svc?.session?.endpoint() ?? net.rpc.endpoints.join(', ')}</dd>
        </div>
        {svc?.connectionError && (
          <div className="status-row">
            <dt>{t('status.row.lastError')}</dt>
            <dd>
              <p className="status-error">{t(svc.connectionError.key)}</p>
              <details className="details tech">
                <summary>{t('status.error.details')}</summary>
                <pre className="call">{svc.connectionError.detail}</pre>
              </details>
            </dd>
          </div>
        )}
        <div className="status-row">
          <dt>{t('status.row.checks')}</dt>
          <dd>{t(net.rpc.crossCheck.length === 0 ? 'status.checks.single' : 'status.checks.cross')}</dd>
        </div>
        <div className="status-row">
          <dt>{t('status.row.newOps')}</dt>
          <dd data-status-gate={STATUS_GATE_ID}><span className={`dot dot-${open ? 'ok' : 'bad'}`} aria-hidden="true" />{t(open ? 'status.newOps.on' : 'status.newOps.off')}</dd>
        </div>
        <div className="status-row">
          <dt>{t('status.row.network')}</dt>
          <dd>{net.label}</dd>
        </div>
        <div className="status-row">
          <dt>{t('details.appCommit')}</dt>
          <dd className="mono">{t('shell.version', { version: build.version, commit: build.commit })}</dd>
        </div>
        <div className="status-row">
          <dt>{t('status.row.release')}</dt>
          <dd data-release={rv.kind}>
            {(rv.kind === 'match' || rv.kind === 'mismatch') && <p className="mono release-digest">{rv.filesDigest}</p>}
            <p>{rv.kind === 'mismatch' ? t('status.release.mismatch', { commit: rv.servedCommit }) : t(`status.release.${rv.kind}`)}</p>
          </dd>
        </div>
      </dl>
    </section>
  );
}
