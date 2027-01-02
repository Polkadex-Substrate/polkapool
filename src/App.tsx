import { ReloadPageButton } from './ui/reload.tsx';
import { connectionName } from './ui/connectionName.ts';
import { createHashRouter, RouterProvider, NavLink, Outlet, Link, useLocation, type RouteObject } from 'react-router-dom';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { focusRouteHeading, routeFocus, skipToContent } from './ui/routeFocus.ts';
import { trackStickyTop } from './ui/stickyTop.ts';
import { countryStop } from './core/status/statusFile.ts';
import { SiteLinks } from './ui/SiteLinks.tsx';
import { POLKADEX_EXPLORER_URL, type PolkadexNetworkConfig } from './config/networks.ts';
import type { BuildInfo } from './ui/environment.ts';
import { t, tKey } from './copy/en.ts';
import { FeedbackTray } from './features/feedback/FeedbackTray.tsx';
import { SwapPage } from './features/swap/SwapPage.tsx';
import { DeferredPage } from './ui/DeferredPage.tsx';
import { AppServicesProvider, useAppServices } from './ui/AppServices.tsx';
import { WalletButton, WalletMenuProvider } from './ui/WalletMenu.tsx';
import { BrandMark, CloseIcon, EmptyIcon } from './ui/icons.tsx';
import { browserFactories, type AppServiceFactories } from './ui/factories.ts';
import { connectionCopy } from './ui/connectionCopy.ts';
import { pageTitle } from './ui/shareLinks.ts';
import { amountText } from './features/swap/format.ts';

export interface AppProps {
  net: Readonly<PolkadexNetworkConfig>;
  build: BuildInfo;
  framed: boolean;
  pathGateway: boolean;
  configOk: boolean;
  /** The mainnet preview: the app opens and connects with an unfinished config; configOk stays false, so nothing can be approved. */
  lookOnly?: boolean;
  /** Network, wallet and storage access; tests pass fakes. Defaults to the browser's. */
  factories?: AppServiceFactories;
}

function Frame({ net, build, pathGateway, configOk, lookOnly = false, factories }: Omit<AppProps, 'framed'>) {
  const f = useMemo(() => factories ?? browserFactories(), [factories]);
  return (
    <AppServicesProvider net={net} configOk={configOk} lookOnly={lookOnly} approvalsAllowed={!pathGateway} appCommit={build.commit} factories={f}>
      <WalletMenuProvider>
        <Shell net={net} build={build} pathGateway={pathGateway} lookOnly={lookOnly} />
      </WalletMenuProvider>
    </AppServicesProvider>
  );
}

const PAGE_NAMES: Readonly<Record<string, 'nav.swap' | 'nav.pool' | 'nav.activity' | 'nav.status' | 'nav.help' | 'nav.faucet' | 'nav.feedback'>> = { '/': 'nav.swap', '/swap': 'nav.swap', '/pool': 'nav.pool', '/activity': 'nav.activity', '/status': 'nav.status', '/help': 'nav.help', '/faucet': 'nav.faucet', '/feedback': 'nav.feedback' };

/**
 * UI-12: the tab title follows the route (set before a deferred page arrives, never carrying state) and is the
 * title of that tab's share page (pageTitle, DECISIONS 289), and an in-app route change moves focus to the new
 * page heading. The first load only sets the title.
 */
function useRoutePresentation(net: Readonly<PolkadexNetworkConfig>): void {
  const { pathname } = useLocation();
  const first = useRef(true);
  useLayoutEffect(() => {
    const key = pathname === '/faucet' && !net.isTestnet ? undefined : PAGE_NAMES[pathname];
    document.title = pageTitle(net, key ? t(key) : t('page.notFoundTitle'));
    if (first.current) { first.current = false; routeFocus.pending = false; return; }
    focusRouteHeading();
  }, [pathname, net]);
}

function Shell({ net, build, pathGateway, lookOnly }: Omit<AppProps, 'framed' | 'factories' | 'configOk'>) {
  const svc = useAppServices()!; // Shell is always inside AppServicesProvider.
  useRoutePresentation(net);
  // #333: reveal focused controls hidden by the sticky bar.
  const topbar = useRef<HTMLElement>(null);
  useLayoutEffect(() => trackStickyTop(topbar.current!), []);
  const { pathname } = useLocation();
  const [testnetHidden, setTestnetHidden] = useState(false);
  // The notice and the label say the same thing, so the page shows one of them at a time (#541).
  const testnetNotice = net.features.testnetBanner && !testnetHidden;
  const networkLabel = testnetNotice ? null : net.isTestnet ? t('network.testnet.badge') : t('network.mainnet.badge');
  const networkLink = useRef<HTMLAnchorElement>(null);
  const connection = svc.conn;
  // The provider renders again on every change of the status file.
  const stop = countryStop(svc.status!.getSnapshot());
  const connectionLabel = t(connectionCopy(connection).badge);
  const connectionTone = connection === 'connected' ? 'ok'
    : connection === 'connecting' || connection === 'reconnecting' ? 'wait' : 'bad';
  const quietFeedback = pathname === '/status' || pathname === '/help';
  return (
    <div className={quietFeedback ? 'app app-quiet-feedback' : 'app'}>
      <a className="skip-link" href="#main-content" onClick={(e) => { e.preventDefault(); skipToContent(); }}>{t('shell.skipToContent')}</a>
      {testnetNotice && (
        <div className="strip strip-testnet" role="note">
          <span className="strip-text">{t('network.testnet.banner')}</span>
          <button type="button" className="strip-close" aria-label={t('shell.dismissNotice')} onClick={() => { setTestnetHidden(true); networkLink.current!.focus(); }}>
            <CloseIcon />
          </button>
        </div>
      )}
      {/* No close button: the preview must never look open for trading. */}
      {lookOnly && <div className="strip strip-testnet" role="note"><span className="strip-text">{t('shell.mainnetPreview')}</span></div>}
      {/* The same for a limited test (DECISIONS 310): everyone sees who may trade and how much. */}
      {!lookOnly && net.trial && <div className="strip strip-testnet" role="note"><span className="strip-text">{t('trial.banner', { cap: amountText(net, net.trial.maxSwapUsdt, 'USDT', 'down') })}</span></div>}
      {/* No close button either: it says why nothing new can start (DECISIONS 315). */}
      {stop && <div className="strip strip-warn" role="note"><span className="strip-text">{t(stop === 'listed' ? 'country.listed' : 'country.unknown')}</span></div>}
      {pathGateway && <div className="strip strip-warn" role="alert"><span className="strip-text">{t('shell.pathGateway')}</span></div>}
      <header className="topbar" ref={topbar}>
        <div className="topbar-inner">
          <Link to="/" className="brand" aria-label={t('app.name')}>
            <BrandMark className="brand-mark" />
            <span className="brand-name"><span className="brand-first">{t('app.name').slice(0, 5)}</span>{t('app.name').slice(5)}</span>
          </Link>
          <nav className="tabs" aria-label={t('nav.main')}>
            <NavLink to={pathname === '/swap' ? '/swap' : '/'} end>{t('nav.swap')}</NavLink>
            <NavLink to="/pool">{t('nav.pool')}</NavLink>
            <NavLink to="/activity">{t('nav.activity')}</NavLink>
            <NavLink to="/status">{t('nav.status')}</NavLink>
            <NavLink to="/help">{t('nav.help')}</NavLink>
          </nav>
          <div className="topbar-end">
            <Link
              to="/status" ref={networkLink}
              className={`network-connection network-connection-${connectionTone}`}
              aria-label={connectionName(networkLabel, connectionLabel, net.label)}
              title={svc?.session?.endpoint() ?? net.rpc.endpoints[0]}
            >
              {networkLabel && <><span className={net.isTestnet ? 'network-label network-label-testnet' : 'network-label'}>{networkLabel}</span>{' '}</>}
              <span className="network-state" role="status" aria-live="polite" aria-atomic="true">
                <span className="connection-dot" aria-hidden="true" />
                {connectionLabel}
              </span>
            </Link>
            <WalletButton wallet={svc?.wallet ?? null} />
          </div>
        </div>
      </header>
      {connection === 'connected' && svc.capabilities?.signing.ok === false && (
        <div className="strip strip-warn">
          <span className="strip-text" role="alert" aria-label={t('runtime.approvals')}>{tKey(svc.capabilities.signing.reason, {}, 'runtime.approvalsUnavailable')} {t('runtime.readsAvailable')}</span>
          {(svc.capabilities.signing.reason === 'runtime.approvalsUnavailable' || svc.capabilities.signing.reason === 'runtime.updateDelayed') && <ReloadPageButton />}
        </div>
      )}
      <main className="main" id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="footer">
        {net.isTestnet && <Link className="footer-explorer" to="/faucet">{t('nav.faucet')}</Link>}
        {/* The report names the page it was opened from (DECISIONS 280). */}
        <Link className="footer-explorer" to="/feedback" state={{ from: pathname }}>{t('shell.feedback')}</Link>
        <a className="footer-explorer" href={POLKADEX_EXPLORER_URL} target="_blank" rel="noopener noreferrer">
          <span>{t('shell.explorer')} <span className="sr-only">{t('shell.newTab')}</span></span>
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M14 3h7v7M21 3 10 14M10 3H3v18h18v-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
        <span className="footer-pages"><SiteLinks className="footer-explorer" /></span>
        <span>{t('shell.version', { version: build.version, commit: build.commit })}</span>
      </footer>
      {pathname !== '/feedback' && <FeedbackTray key={pathname} net={net} build={build} />}
    </div>
  );
}

function NotFound() {
  return (
    <section className="card page-card empty" aria-labelledby="notfound-title">
      <EmptyIcon kind="help" className="empty-icon" />
      <h1 id="notfound-title" className="empty-title" tabIndex={-1}>{t('shell.notFound')}</h1>
      <Link to="/" className="btn btn-accent">{t('shell.backToSwap')}</Link>
    </section>
  );
}

/** The route tree, exported so tests can mount it in a memory router. */
export function appRoutes(rest: Omit<AppProps, 'framed'>): RouteObject[] {
  return [
    {
      path: '/',
      element: <Frame {...rest} />,
      children: [
        { index: true, element: <SwapPage /> },
        { path: 'swap', element: <SwapPage /> },
        { path: 'pool', element: <DeferredPage key="pool" page="pool" net={rest.net} build={rest.build} /> },
        { path: 'activity', element: <DeferredPage key="activity" page="activity" net={rest.net} build={rest.build} /> },
        { path: 'status', element: <DeferredPage key="status" page="status" net={rest.net} build={rest.build} /> },
        { path: 'help', element: <DeferredPage key="help" page="help" net={rest.net} build={rest.build} /> },
        ...(rest.net.isTestnet ? [{ path: 'faucet', element: <DeferredPage key="faucet" page="faucet" net={rest.net} build={rest.build} /> }] : []),
        { path: 'feedback', element: <DeferredPage key="feedback" page="feedback" net={rest.net} build={rest.build} /> },
        { path: '*', element: <NotFound /> },
      ],
    },
  ];
}

function RoutedApp(rest: Omit<AppProps, 'framed'>) {
  const router = useMemo(() => createHashRouter(appRoutes(rest)), [rest.net, rest.build, rest.pathGateway, rest.configOk, rest.lookOnly, rest.factories]);
  return <RouterProvider router={router} />;
}

export function App(props: AppProps) {
  const { framed, ...rest } = props;
  // Framed: render nothing of the app, not even its router (T15).
  if (framed) {
    return <div className="blocked" role="alert">{t('shell.framed')}</div>;
  }
  // Settings that fail validation: render nothing of the app, not even its
  // router, so no swap or pool action can be reached (fail closed).
  if (!rest.configOk && !rest.lookOnly) {
    return <div className="blocked" role="alert">{t('shell.configBlocked')}</div>;
  }
  return <RoutedApp {...rest} />;
}
