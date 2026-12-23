// Build-time constants injected by vite.config.ts (define).
declare const __NETWORK_ID__: 'polkadex' | 'polkadex-testnet';
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __POLKADEX_RPC_URL__: string | null;
/** True only in the look-only mainnet preview build (MAINNET_PREVIEW=1, docs/RELEASE.md section 11a). */
declare const __MAINNET_PREVIEW__: boolean;
