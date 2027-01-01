import { Fragment, useEffect, useRef } from 'react';
import { Link, useInRouterContext, useSearchParams } from 'react-router-dom';
import { t, type CopyKey } from '../../copy/en.ts';
import { ChevronIcon } from '../../ui/icons.tsx';
import { noDeliveryDeadline, TESTNET, type PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';
import type { ReleaseLoader } from '../../core/release/manifest.ts';
import { useReleaseView } from '../../ui/useRelease.ts';
import { useAppServices } from '../../ui/AppServices.tsx';
import { moveDirection } from '../status/direction.ts';
import { helpMoveOutKey } from '../../core/status/view.ts';
import { limitVars } from '../swap/format.ts';
import { SiteLinks } from '../../ui/SiteLinks.tsx';
import { SEPOLIA, walletToken } from '../../config/bridge.ts';
import { windowText } from '../bridge/windowText.ts';

/** Short answers, each a native details element (UX rule 5.4). */
const FAQ: ReadonlyArray<readonly [CopyKey, CopyKey]> = [
  ['help.q.realApp', 'help.realApp'],
  ['help.q.wallets', 'help.wallets'],
  ['help.q.country', 'help.country'],
  ['help.q.minimum', 'help.minimum'],
  ['trade.swapGuide', 'trade.walletControl'],
  ['help.q.cancel', 'help.cancel'],
  ['help.q.fees', 'help.fees'],
  ['help.q.times', 'help.times'],
  ['help.q.protection', 'swap.protection.help'],
  ['help.q.poolShares', 'help.poolShares'],
  ['help.q.pool', 'help.pool'],
  ['help.q.usdtLeft', 'help.usdtLeft'],
  ['help.q.moveClosed', 'help.moveClosed'],
  ['help.q.usdtBack', 'help.usdtBack'],
  ['help.q.expired', 'help.expired'],
  ['help.q.support', 'help.support'],
];

/**
 * A network whose moves use timeout 0 (testnet) has no delivery deadline:
 * "Transfer expired" cannot happen there, so Help answers "a transfer has not
 * arrived" instead, and the times answer names no window.
 */
function faqFor(net?: Readonly<PolkadexNetworkConfig>) {
  // Without moves there is no delivery to wait for and nothing that can expire.
  if (net && !net.bridge) return FAQ.filter(([q]) => q !== 'help.q.expired').map(([q, a]): readonly [CopyKey, CopyKey] => q === 'help.q.times' ? [q, 'help.timesNoMoves'] : [q, a]);
  if (!noDeliveryDeadline(net)) return FAQ;
  return FAQ.map(([q, a]): readonly [CopyKey, CopyKey] => q === 'help.q.expired' ? ['help.q.noDeadline', 'help.noDeadline'] : q === 'help.q.times' ? [q, 'help.timesNoDeadline'] : [q, a]);
}

/** Limits named in the answers, from config: the delivery window and the protection maximum. */
function answerVars(net?: Readonly<PolkadexNetworkConfig>): { window: string; max: string; walletMin: string; protectionMax: string; poolFee: string; network: string; chain: string } {
  const seconds = net?.bridge?.timeoutSeconds;
  const limits = limitVars(net ?? TESTNET);
  return {
    ...limits,
    window: seconds ? t('help.window', { window: windowText(seconds) }) : t('help.windowNone'),
    max: limits.protectionMax,
    network: net?.label ?? '',
    chain: net?.bridge?.chainName ?? '',
  };
}

/**
 * The paragraphs of one answer. The move-out state sentence comes from the same `directionView`
 * Status reads (UI-9), so Help and Status cannot disagree. Without a move configuration the
 * sentences that need a chain name are not rendered.
 */
function paragraphs(q: CopyKey, a: CopyKey, net: Readonly<PolkadexNetworkConfig> | undefined, stateKey: CopyKey): CopyKey[] {
  const bridge = !!net?.bridge;
  // #104 measured arrival on the testnet Sepolia route, not the later return receipt.
  const measured = net?.isTestnet && net.bridge?.chainId === SEPOLIA.chainId;
  if (a === 'help.timesNoDeadline' && measured) return [a, 'help.deliverySample'];
  if (a === 'help.noDeadline') return [a, measured ? 'help.deliverySample' : 'help.deliveryEstimate'];
  if (q === 'trade.swapGuide') return [a, 'trade.guide.amount', 'trade.guide.review', 'trade.guide.approve'];
  if (q === 'help.q.poolShares') return [a, 'trade.guide.pool'];
  if (q === 'help.q.cancel') return [a, 'tx.cancelInWallet', 'help.approved'];
  if (q === 'help.q.country') return [a, 'help.countryLimits'];
  if (q === 'help.q.wallets') return bridge ? [a, 'help.walletsMove'] : [a];
  if (q === 'help.q.usdtLeft') return [a, stateKey];
  if (q === 'help.q.usdtBack') return bridge ? [a, stateKey, ...(stateKey === 'help.moveOut.open' ? [] : ['help.usdtStays' as const])] : ['help.moveOut.none'];
  return [a];
}

type HelpProps = { net?: Readonly<PolkadexNetworkConfig>; build?: BuildInfo; loadRelease?: ReleaseLoader };

export function HelpPage(props: HelpProps) {
  return useInRouterContext() ? <RoutedHelp {...props} /> : <HelpContent {...props} />;
}

function RoutedHelp(props: HelpProps) {
  const [params] = useSearchParams();
  const topic = params.get('topic');
  const target = topic === 'pool-shares' ? 'help.q.poolShares' : topic === 'move-closed' ? 'help.q.moveClosed' : undefined;
  return <HelpContent {...props} target={target} />;
}

function HelpContent({ net, build, loadRelease, target }: HelpProps & { target?: CopyKey | undefined }) {
  const answer = useRef<HTMLElement>(null);
  useEffect(() => {
    // The deferred route focuses its heading first. Respect anyone who has already moved on.
    if (target && (document.activeElement === document.body || document.activeElement === document.getElementById('help-title'))) {
      answer.current!.focus();
    }
  }, [target]);
  const svc = useAppServices();
  const status = svc?.status?.getSnapshot();
  const countryLimits = status?.kind === 'verified' && status.body.blockedCountries;
  const stateKey = (net ? helpMoveOutKey(moveDirection(net, svc, 'moveOut')) : 'help.moveOut.none') as CopyKey;
  const base = answerVars(net);
  const vars = { ...base, direction: net?.bridge ? t('move.out', { network: net.label, chain: net.bridge.chainName }) : '' };
  return (
    <section className="card page-card" aria-labelledby="help-title">
      <h1 id="help-title" className="card-title">{t('nav.help')}</h1>
      <p className="muted">{t('placeholder.help', vars)}</p>
      <div className="faq">
        {faqFor(net).map(([q, a]) => (
          <Fragment key={q}>
          {q === 'help.q.realApp' && <h2 className="section-title">{t('help.start')}</h2>}
          {q === 'trade.swapGuide' && <h2 className="section-title">{t('help.trading')}</h2>}
          {q === 'help.q.usdtLeft' && <h2 className="section-title">{t('help.networks')}</h2>}
          {q === 'help.q.support' && <h2 className="section-title">{t('help.supportTitle')}</h2>}
          <details className="faq-item" open={q === target}>
            <summary ref={q === target ? answer : null}>{t(q === 'help.q.country' && countryLimits ? 'help.q.countryActive' : q, vars)}<ChevronIcon className="chev" /></summary>
            {paragraphs(q, a, net, stateKey).map((key) => <p key={key}>{t(key, vars)}</p>)}
          </details>
          </Fragment>
        ))}
        {walletToken(net?.bridge, 'USDT') && <details className="faq-item">
          <summary>{t('help.q.missingToken')}<ChevronIcon className="chev" /></summary>
          <p>{t('help.missingToken', vars)}</p>
        </details>}
      </div>
      {net && build && <RealAppPanel net={net} build={build} loadRelease={loadRelease} />}
      <p className="help-feedback">{t('help.feedback')} <FeedbackLink /></p>
      <p className="help-pages">{t('help.website')} <SiteLinks className="link" /></p>
    </section>
  );
}

/** "Report a problem" (DECISIONS 280); Help is also shown outside the app's router, where it is a plain hash link. */
function FeedbackLink() {
  const label = t('help.feedbackLink');
  return useInRouterContext() ? <Link className="link" to="/feedback" state={{ from: '/help' }}>{label}</Link> : <a className="link" href="#/feedback">{label}</a>;
}

/**
 * "Is this the real app?" (FR-C4): the one official address from config, this
 * copy's release fingerprint, and where releases are published. No content
 * address is shown because none exists until the app is published that way.
 */
function RealAppPanel({ net, build, loadRelease }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo; loadRelease: ReleaseLoader | undefined }) {
  const rv = useReleaseView(build, loadRelease);
  const where = net.release.publishUrl, notes = net.release.notesUrl;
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
            <span className="dd-note">{rv.kind === 'mismatch' ? t('status.release.mismatch', { commit: rv.servedCommit }) : t(`status.release.${rv.kind}`)}
              {/* Asked only where there is something to compare with (#535). */}
              {rv.kind === 'match' && notes && <> {t('status.release.compare')} <a href={notes} target="_blank" rel="noopener noreferrer">{t('status.notes.link')}</a></>}</span>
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
