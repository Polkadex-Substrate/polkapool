import type { ComponentType } from 'react';
import type { PolkadexNetworkConfig } from '../config/networks.ts';
import type { BuildInfo } from './environment.ts';

export interface PageProps { net: Readonly<PolkadexNetworkConfig>; build: BuildInfo }
export type PageModule = { default: ComponentType<PageProps> };
// Secondary screens are fetched only when opened. Keeping these imports here
// makes failed and delayed downloads testable without replacing the router.
export const pageLoaders = {
  faucet: async (): Promise<PageModule> => ({ default: (await import('../features/faucet/FaucetPage.tsx')).FaucetPage }),
  pool: async (): Promise<PageModule> => ({ default: (await import('../features/pool/PoolPage.tsx')).PoolPage }),
  activity: async (): Promise<PageModule> => ({ default: (await import('../features/activity/ActivityPage.tsx')).ActivityPage }),
  status: async (): Promise<PageModule> => ({ default: (await import('../features/status/StatusPage.tsx')).StatusPage }),
  help: async (): Promise<PageModule> => ({ default: (await import('../features/help/HelpPage.tsx')).HelpPage }),
  feedback: async (): Promise<PageModule> => ({ default: (await import('../features/feedback/FeedbackPage.tsx')).FeedbackPage }),
};
export type DeferredPage = keyof typeof pageLoaders;
