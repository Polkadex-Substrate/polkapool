import { t, type CopyKey } from '../../copy/en.ts';
import { ChevronIcon } from '../../ui/icons.tsx';
import { noDeliveryDeadline, type PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import type { ReleaseLoader } from '../../core/release/manifest.ts';
import { useReleaseView } from '../../ui/useRelease.ts';
import { DEFAULT_LIMITS } from '../../config/limits.ts';
import { percentText } from '../swap/format.ts';

/** Short answers, each a native details element (UX rule 5.4). */
const FAQ: ReadonlyArray<readonly [CopyKey, CopyKey]> = [
  ['help.q.realApp', 'help.realApp'],
  ['help.q.wallets', 'help.wallets'],
  ['help.q.fees', 'help.fees'],
  ['help.q.times', 'help.times'],
  ['help.q.protection', 'swap.protection.help'],
  ['help.q.pool', 'help.pool'],
  ['help.q.usdtLeft', 'help.usdtLeft'],
  ['help.q.usdtBack', 'help.usdtBack'],
  ['help.q.expired', 'help.expired'],
  ['help.q.minimum', 'help.minimum'],
  ['help.q.support', 'help.support'],
];

/**
 * A network whose moves use timeout 0 (testnet) has no delivery deadline:
 * "Transfer expired" cannot happen there, so Help answers "a transfer has not
 * arrived" instead, and the times answer names no window.
 */
function faqFor(net?: Readonly<PolkadexNetworkConfig>) {
  if (!noDeliveryDeadline(net)) return FAQ;
  return FAQ.map(([q, a]): readonly [CopyKey, CopyKey] => q === 'help.q.expired' ? ['help.q.noDeadline', 'help.noDeadline'] : q === 'help.q.times' ? [q, 'help.timesNoDeadline'] : [q, a]);
}

/** Limits named in the answers, from config: the delivery window and the protection maximum. */
function answerVars(net?: Readonly<PolkadexNetworkConfig>): { window: string; max: string } {
  const seconds = net?.bridge?.timeoutSeconds;
  return {
    window: seconds ? t('help.window', { hours: String(seconds / 3600) }) : t('help.windowNone'),
    max: t('swap.percent', { x: percentText((net?.limits ?? DEFAULT_LIMITS).protectionMaxBps) }),
  };
}

export function HelpPage({ net, build, loadRelease }: { net?: Readonly<PolkadexNetworkConfig>; build?: BuildInfo; loadRelease?: ReleaseLoader }) {
  const vars = answerVars(net);
  return (
    <section className="card page-card" aria-labelledby="help-title">
      <h1 id="help-title" className="card-title">{t('nav.help')}</h1>
      <p className="muted">{t('placeholder.help')}</p>
      {net && build && <RealAppPanel net={net} build={build} loadRelease={loadRelease} />}
      <div className="faq">
        {faqFor(net).map(([q, a]) => (
          <details key={q} className="faq-item">
            <summary>{t(q)}<ChevronIcon className="chev" /></summary>
            <p>{t(a, vars)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/**
 * "Is this the real app?" (FR-C4): the one official address from config, this
 * copy's release fingerprint, and where releases are published. No content
 * address is shown because none exists until the app is published that way.
 */
function RealAppPanel({ net, build, loadRelease }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo; loadRelease: ReleaseLoader | undefined }) {
  const rv = useReleaseView(build, loadRelease);
  const where = net.release.publishUrl;
  return (
    <section className="real-app" data-panel="real-app" aria-labelledby="real-app-title">
      <h2 id="real-app-title" className="section-title">{t('help.real.title')}</h2>
      <p className="muted small">{t('help.real.note')}</p>
      <dl className="kv">
        <div><dt>{t('help.real.address')}</dt><dd className="mono">{net.siteUrl}</dd></div>
        <div>
          <dt>{t('status.row.release')}</dt>
          <dd data-release={rv.kind}>
            {(rv.kind === 'match' || rv.kind === 'mismatch') && <span className="mono release-digest">{rv.filesDigest}</span>}
            <span className="dd-note">{rv.kind === 'mismatch' ? t('status.release.mismatch', { commit: rv.servedCommit }) : t(`status.release.${rv.kind}`)}</span>
          </dd>
        </div>
        <div>
          <dt>{t('help.real.published')}</dt>
          <dd>{where ? <a href={where} target="_blank" rel="noopener noreferrer">{where}</a> : t('help.real.publishNone')}</dd>
        </div>
      </dl>
    </section>
  );
}
