// Which browser the app is running in, for wallet guidance (PRD J7) and for
// naming extensions the way people know them. Pure functions over plain
// values read once from window, so they are unit tested.
//
// What is detected and how:
// - A phone or tablet: the user agent, plus iPadOS (which reports a desktop
//   Safari agent but has touch points).
// - Nova Wallet's in-app browser: Nova injects its Polkadex accounts under the
//   polkadot-js key and marks itself with window.walletExtension.isNovaWallet.
//   Without that mark the accounts would be labelled "polkadot.js".
// - SubWallet or Talisman in-app browsers: their key in injectedWeb3 on a phone
//   (browser extensions do not exist in phone browsers, so on a phone the key
//   can only come from the app's own browser).
// - An Ethereum-only app browser (MetaMask mobile and others): an Ethereum
//   provider and no Polkadex wallet at all.
// Every read is wrapped: a hostile or half-built window must not stop the app.

export interface EnvWindowLike {
  navigator?: { userAgent?: string; maxTouchPoints?: number } | null;
  walletExtension?: { isNovaWallet?: boolean } | null;
  injectedWeb3?: Record<string, unknown> | null;
  ethereum?: unknown;
}

export type InAppBrowser = 'nova' | 'subwallet' | 'talisman' | 'evmOnly' | null;

export interface WalletEnvironment {
  /** A phone or tablet. */
  mobile: boolean;
  /** The wallet app whose built-in browser this is, when it can be told. */
  inApp: InAppBrowser;
  /** Nova marks itself; its accounts arrive under the polkadot-js key. */
  nova: boolean;
}

export const DESKTOP: WalletEnvironment = Object.freeze({ mobile: false, inApp: null, nova: false });

function read<T>(fn: () => T): T | undefined {
  try { return fn(); } catch { return undefined; }
}

export function isMobileAgent(ua: string, touchPoints: number): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  return /Macintosh/.test(ua) && touchPoints > 1; // iPadOS asks for the desktop site
}

export function detectEnvironment(win: EnvWindowLike | null | undefined): WalletEnvironment {
  if (!win) return DESKTOP;
  const ua = read(() => win.navigator?.userAgent) ?? '';
  const touch = read(() => win.navigator?.maxTouchPoints) ?? 0;
  const mobile = isMobileAgent(typeof ua === 'string' ? ua : '', typeof touch === 'number' ? touch : 0);
  const nova = read(() => win.walletExtension?.isNovaWallet) === true;
  const keys = read(() => { const m = win.injectedWeb3; return m && typeof m === 'object' ? Object.keys(m) : []; }) ?? [];
  const eth = read(() => win.ethereum);
  let inApp: InAppBrowser = null;
  if (nova) inApp = 'nova';
  else if (mobile && keys.includes('subwallet-js')) inApp = 'subwallet';
  else if (mobile && keys.includes('talisman')) inApp = 'talisman';
  else if (mobile && keys.length === 0 && !!eth && typeof eth === 'object') inApp = 'evmOnly';
  return { mobile, inApp, nova };
}

/** Extension keys as people know them; unknown keys are shown as given. */
const NAMES: Readonly<Record<string, string>> = Object.freeze({
  'polkadot-js': 'polkadot.js', talisman: 'Talisman', 'subwallet-js': 'SubWallet', nova: 'Nova Wallet',
  polkagate: 'PolkaGate', 'fearless-wallet': 'Fearless Wallet', enkrypt: 'Enkrypt',
});

export function extensionLabel(key: string, env: Pick<WalletEnvironment, 'nova'> = DESKTOP): string {
  if (key === 'polkadot-js' && env.nova) return NAMES.nova!;
  return Object.prototype.hasOwnProperty.call(NAMES, key) ? NAMES[key]! : key;
}

/**
 * What a phone user is told when no Polkadex wallet can be reached (J7):
 * 'openInApp' in a plain phone browser, 'evmOnly' inside an Ethereum-only
 * wallet app. On a computer, or with a wallet present, nothing extra.
 */
export function polkadexGuidance(env: WalletEnvironment, hasPolkadexWallet: boolean): 'openInApp' | 'evmOnly' | null {
  if (!env.mobile || hasPolkadexWallet) return null;
  return env.inApp === 'evmOnly' ? 'evmOnly' : 'openInApp';
}
