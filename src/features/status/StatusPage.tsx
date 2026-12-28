import { t, tKey } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import { STATUS_GATE_ID, currentStatusState, statusGate } from '../../chain/statusGate.ts';
import { useAppServices } from '../../ui/AppServices.tsx';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReleaseLoader } from '../../core/release/manifest.ts';
import { useReleaseView } from '../../ui/useRelease.ts';
import { fileView, poolStatusView, type DirectionKind } from '../../core/status/view.ts';
import { moveDirection } from './direction.ts';
import type { PoolController, PoolSnapshot } from '../pool/controller.ts';
import { amountText, limitVars } from '../swap/format.ts';
import { noSub } from '../../ui/noSub.ts';
import { connectionCopy } from '../../ui/connectionCopy.ts';

const NO_SNAPSHOT = (): null => null;
/** Country names in the app's one language; a code without a name shows as the code. */
const COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
/** The pool snapshot, or null before the pool controller exists. */
function usePoolSnapshot(c: PoolController | null | undefined): PoolSnapshot | null {
  return useSyncExternalStore(c?.subscribe ?? noSub, c?.getSnapshot ?? NO_SNAPSHOT, c?.getSnapshot ?? NO_SNAPSHOT);
}
const DIRECTIONS = [['in', 'moveIn', 'status.row.moveIn'], ['out', 'moveOut', 'status.row.moveOut']] as const;
const DOT: Record<DirectionKind, string> = { open: 'ok', paused: 'bad', unavailable: 'bad', unknown: 'wait' };

export function StatusPage({ net, build, loadRelease }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo; loadRelease?: ReleaseLoader }) {
  const svc = useAppServices();
  const rv = useReleaseView(build, loadRelease);
  const pool = svc?.pool ?? null;
  const ps = usePoolSnapshot(pool);
  // The pool read runs on every head only while a page that shows it is open.
  useEffect(() => {
    if (!pool) return undefined;
    pool.setActive(true);
    return () => pool.setActive(false);
  }, [pool]);
  // The rows that depend on time (New swaps, both Moves rows, Status file) are read again once a minute and
  // when the tab is shown again. A row that flips is not announced and nothing takes focus (UI-21).
  const [, setTick] = useState(0);
  const factories = svc?.factories;
  useEffect(() => {
    const again = (): void => setTick((n) => n + 1);
    let handle: unknown = null;
    const schedule = (): void => {
      handle = factories?.setTimeout ? factories.setTimeout(() => { again(); schedule(); }, 60_000) : globalThis.setTimeout(() => { again(); schedule(); }, 60_000);
    };
    schedule();
    const onVisible = (): void => { if (document.visibilityState !== 'hidden') again(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (factories?.clearTimeout) factories.clearTimeout(handle); else globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [factories]);
  // Without services there is no verified file, so the fallback gate stays closed.
  const st = svc?.status?.getSnapshot() ?? currentStatusState(net);
  const open = svc?.status ? svc.status.allows('swap') : statusGate('swap', st, net);
  const conn = svc?.conn ?? 'connecting';
  const connKey = svc?.sessionLoadFailed ? 'network.connection.offline' : connectionCopy(conn).status;
  // Words carry every state; the dot only repeats them (never colour alone).
  const poolView = poolStatusView({ pool: ps?.pool ?? 'unknown', state: ps?.state ?? null, headKnown: ps?.head != null });
  const file = fileView(st);
  const signing = conn === 'connected' ? svc?.capabilities?.signing : null;
  const signingKey = !signing ? 'status.runtime.unknown' : signing.ok ? 'status.runtime.supported' : signing.reason;
  const signingTone = signingKey === 'status.runtime.supported' ? 'ok'
    : signingKey === 'status.runtime.unknown' || signingKey === 'runtime.checking' ? 'wait' : 'bad';
  const connTone = conn === 'connected' ? 'ok' : conn === 'connecting' ? 'wait' : 'bad';
  return (
    <section className="card page-card" aria-labelledby="status-title">
      <h1 id="status-title" className="card-title">{t('nav.status')}</h1>
      <h2 className="section-title">{t('status.access')}</h2>
      <dl className="status-list">
        <div className="status-row">
          <dt>{t('status.row.connection')}</dt>
          <dd><span><span className={`dot dot-${connTone}`} aria-hidden="true" />{t(connKey, { endpoint: svc?.session?.endpoint() ?? '' })}</span></dd>
        </div>
        <div className="status-row">
          <dt>{t('status.row.runtimeCheck')}</dt>
          <dd><span role="status" aria-live="polite" aria-label={t('status.row.runtimeCheck')}><span className={`dot dot-${signingTone}`} aria-hidden="true" />{tKey(signingKey, {}, 'status.noMessage')}</span></dd>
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
      </dl>
      <h2 className="section-title">{t('status.available')}</h2>
      <dl className="status-list">
        <div className="status-row">
          <dt>{t('status.row.newOps')}</dt>
          <dd data-status-gate={STATUS_GATE_ID}><span className={`dot dot-${open ? 'ok' : 'bad'}`} aria-hidden="true" />{t(open ? 'status.newOps.on' : 'status.newOps.off')}</dd>
        </div>
        <div className="status-row" data-row="pool">
          <dt>{t('status.row.pool')}</dt>
          <dd>{poolView.kind === 'value'
            ? t('status.pool.exists', { pdex: amountText(net, poolView.reservePdex, 'PDEX', 'down'), usdt: amountText(net, poolView.reserveUsdt, 'USDT', 'down'), fee: t('pool.feeValue', limitVars(net)) })
            : t(poolView.kind === 'loading' ? 'pool.depth.loading' : poolView.kind === 'none' ? 'value.none' : 'value.unknown')}</dd>
        </div>
        {DIRECTIONS.map(([d, feature, rowKey]) => {
          const v = moveDirection(net, svc, feature);
          return (
            <div key={d} className="status-row" data-direction={d} data-state={v.kind}>
              <dt>{t(rowKey)}</dt>
              <dd>
                <span className={`dot dot-${DOT[v.kind]}`} aria-hidden="true" />{t(v.kind === 'unknown' ? 'value.unknown' : `status.dir.${v.kind}`)}
                <span className="dd-note">{tKey(v.whyKey, {}, 'status.noMessage')}</span>
              </dd>
            </div>
          );
        })}
        <div className="status-row" data-row="file">
          <dt>{t('status.row.file')}</dt>
          <dd>
            {file.kind === 'verified'
              ? <>
                  {t('status.file.summary', { mode: t(`status.mode.${file.mode}`), seq: String(file.seq), when: file.signed })}
                  <span className="dd-note">{file.off.length > 0 ? t('status.file.off', { list: file.off.map((f) => t(`status.feature.${f}`)).join(', ') }) : t('status.file.none')}</span>
                  {file.blockedCountries && <span className="dd-note">{t('status.file.countries', { list: file.blockedCountries.map((c) => COUNTRY_NAMES.of(c)).join(', ') })}</span>}
                  {file.messageKey && <span className="dd-note">{tKey(file.messageKey, {}, 'status.noMessage')}</span>}
                </>
              : tKey(file.reasonKey, {}, 'status.noMessage')}
          </dd>
        </div>
      </dl>
      <h2 className="section-title">{t('status.version')}</h2>
      <dl className="status-list">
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
        <div className="status-row" data-row="notes">
          <dt>{t('status.row.notes')}</dt>
          <dd>{net.release.notesUrl
            ? <a href={net.release.notesUrl} target="_blank" rel="noopener noreferrer">{t('status.notes.link')}</a>
            : t('status.notes.none')}</dd>
        </div>
      </dl>
    </section>
  );
}
