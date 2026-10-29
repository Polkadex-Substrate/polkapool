import { createHashRouter, RouterProvider, NavLink, Outlet, Link, type RouteObject } from 'react-router-dom';
import { useMemo } from 'react';
import type { PolkadexNetworkConfig } from './config/networks.ts';
import type { BuildInfo } from './ui/environment.ts';
import { t } from './copy/en.ts';
import { SwapPage } from './features/swap/SwapPage.tsx';
import { PoolPage } from './features/pool/PoolPage.tsx';
import { ActivityPage } from './features/activity/ActivityPage.tsx';
import { StatusPage } from './features/status/StatusPage.tsx';
import { HelpPage } from './features/help/HelpPage.tsx';
import { AppServicesProvider } from './ui/AppServices.tsx';
import { browserFactories, type AppServiceFactories } from './ui/factories.ts';

export interface AppProps {
  net: Readonly<PolkadexNetworkConfig>;
  build: BuildInfo;
  framed: boolean;
  pathGateway: boolean;
  configOk: boolean;
  /** Network, wallet and storage access; tests pass fakes. Defaults to the browser's. */
  factories?: AppServiceFactories;
}

function Frame({ net, build, pathGateway, configOk, factories }: Omit<AppProps, 'framed'>) {
  const f = useMemo(() => factories ?? browserFactories(), [factories]);
  return (
    <AppServicesProvider net={net} configOk={configOk} approvalsAllowed={!pathGateway} appCommit={build.commit} factories={f}>
    <div className="app">
      {net.features.testnetBanner && (
        <div className="banner banner-testnet" role="note">{t('network.testnet.banner')}</div>
      )}
      {pathGateway && <div className="banner banner-warn" role="alert">{t('shell.pathGateway')}</div>}
      {!configOk && <div className="banner banner-warn" role="alert">{t('shell.configProblem')}</div>}
      <header className="header">
        <Link to="/" className="brand">{t('app.name')}</Link>
        <span className={net.isTestnet ? 'badge badge-testnet' : 'badge'}>
          {net.isTestnet ? t('network.testnet.badge') : t('network.mainnet.badge')}
        </span>
      </header>
      <nav className="nav" aria-label={t('nav.main')}>
        <NavLink to="/" end>{t('nav.swap')}</NavLink>
        <NavLink to="/pool">{t('nav.pool')}</NavLink>
        <NavLink to="/activity">{t('nav.activity')}</NavLink>
        <NavLink to="/status">{t('nav.status')}</NavLink>
        <NavLink to="/help">{t('nav.help')}</NavLink>
      </nav>
      <main className="main">
        <Outlet />
      </main>
      <footer className="footer">
        {t('shell.version', { version: build.version, commit: build.commit })}
      </footer>
    </div>
    </AppServicesProvider>
  );
}

function NotFound() {
  return (
    <section className="card">
      <p>{t('shell.notFound')}</p>
      <Link to="/">{t('shell.backToSwap')}</Link>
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
        { path: 'pool', element: <PoolPage /> },
        { path: 'activity', element: <ActivityPage /> },
        { path: 'status', element: <StatusPage net={rest.net} build={rest.build} /> },
        { path: 'help', element: <HelpPage /> },
        { path: '*', element: <NotFound /> },
      ],
    },
  ];
}

function RoutedApp(rest: Omit<AppProps, 'framed'>) {
  const router = useMemo(() => createHashRouter(appRoutes(rest)), [rest.net, rest.build, rest.pathGateway, rest.configOk, rest.factories]);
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
  if (!rest.configOk) {
    return <div className="blocked" role="alert">{t('shell.configBlocked')}</div>;
  }
  return <RoutedApp {...rest} />;
}
