import { t } from '../../copy/en.ts';
import type { PolkadexNetworkConfig } from '../../config/networks.ts';
import type { BuildInfo } from '../../ui/environment.ts';

export function StatusPage({ net, build }: { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo }) {
  return (
    <section className="card" aria-labelledby="status-title">
      <h1 id="status-title">{t('nav.status')}</h1>
      <p>{t('placeholder.status')}</p>
      <p>{net.label}</p>
      <p>{t('shell.version', { version: build.version, commit: build.commit })}</p>
    </section>
  );
}
