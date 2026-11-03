// Which browser the app runs in (PRD J7), extension labels (Nova inside its
// own browser), the WalletConnect decision (spike S7, flag refused) and the
// bridge chain fields the switch prompt needs.

import { describe, expect, test } from 'vitest';
import { DESKTOP, detectEnvironment, extensionLabel, isMobileAgent, polkadexGuidance, type EnvWindowLike } from '../../src/wallets/environment.ts';
import { walletConnectAvailability } from '../../src/wallets/walletconnect.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { buildCsp } from '../../src/config/csp.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const nav = (userAgent: string, maxTouchPoints = 0) => ({ userAgent, maxTouchPoints });

describe('detectEnvironment', () => {
  test('phones, iPadOS asking for the desktop site, and computers', () => {
    expect(isMobileAgent(IPHONE, 5)).toBe(true);
    expect(isMobileAgent(ANDROID, 5)).toBe(true);
    expect(isMobileAgent(MAC, 5)).toBe(true); // iPadOS
    expect(isMobileAgent(MAC, 0)).toBe(false);
    expect(isMobileAgent('Mozilla/5.0 (Windows NT 10.0)', 10)).toBe(false);
  });
  test('Nova marks itself and its accounts come under polkadot-js; labelled Nova Wallet only there', () => {
    const env = detectEnvironment({ navigator: nav(IPHONE, 5), walletExtension: { isNovaWallet: true }, injectedWeb3: { 'polkadot-js': {} } });
    expect(env).toEqual({ mobile: true, inApp: 'nova', nova: true });
    expect(extensionLabel('polkadot-js', env)).toBe('Nova Wallet');
    expect(extensionLabel('polkadot-js')).toBe('polkadot.js');
    expect(extensionLabel('polkadot-js', detectEnvironment({ navigator: nav(MAC), injectedWeb3: { 'polkadot-js': {} } }))).toBe('polkadot.js');
    expect(extensionLabel('nova')).toBe('Nova Wallet');
    expect(extensionLabel('subwallet-js')).toBe('SubWallet');
    expect(extensionLabel('custom-thing')).toBe('custom-thing');
    expect(extensionLabel('constructor')).toBe('constructor'); // no prototype names
  });
  test('SubWallet and Talisman app browsers on a phone; the same keys on a computer are extensions', () => {
    expect(detectEnvironment({ navigator: nav(ANDROID), injectedWeb3: { 'subwallet-js': {}, 'polkadot-js': {} } }).inApp).toBe('subwallet');
    expect(detectEnvironment({ navigator: nav(ANDROID), injectedWeb3: { talisman: {} } }).inApp).toBe('talisman');
    expect(detectEnvironment({ navigator: nav(MAC), injectedWeb3: { 'subwallet-js': {} } })).toEqual(DESKTOP);
  });
  test('an Ethereum-only app browser, a plain phone browser, a computer, no window', () => {
    expect(detectEnvironment({ navigator: nav(IPHONE), ethereum: { isMetaMask: true } }).inApp).toBe('evmOnly');
    expect(detectEnvironment({ navigator: nav(IPHONE), injectedWeb3: null })).toEqual({ mobile: true, inApp: null, nova: false });
    expect(detectEnvironment({ navigator: nav(IPHONE), injectedWeb3: 'odd' as unknown as Record<string, unknown> })).toEqual({ mobile: true, inApp: null, nova: false });
    expect(detectEnvironment({ navigator: nav(MAC), ethereum: {} }).inApp).toBeNull();
    expect(detectEnvironment(null)).toEqual(DESKTOP);
    expect(detectEnvironment({ navigator: { userAgent: 7 as unknown as string, maxTouchPoints: 'x' as unknown as number } })).toEqual(DESKTOP);
  });
  test('a window whose properties throw is treated as a plain computer browser', () => {
    const hostile = {} as EnvWindowLike;
    for (const k of ['navigator', 'walletExtension', 'injectedWeb3', 'ethereum']) Object.defineProperty(hostile, k, { get() { throw new Error('denied'); } });
    expect(detectEnvironment(hostile)).toEqual(DESKTOP);
  });
  test('guidance: only on a phone without a Polkadex wallet', () => {
    expect(polkadexGuidance(DESKTOP, false)).toBeNull();
    expect(polkadexGuidance({ mobile: true, inApp: null, nova: false }, true)).toBeNull();
    expect(polkadexGuidance({ mobile: true, inApp: null, nova: false }, false)).toBe('openInApp');
    expect(polkadexGuidance({ mobile: true, inApp: 'evmOnly', nova: false }, false)).toBe('evmOnly');
  });
});

describe('WalletConnect (spike S7): interface only, never on in this build', () => {
  test('availability says why it is not offered', () => {
    expect(walletConnectAvailability(false)).toEqual({ available: false, reason: 'flagOff' });
    expect(walletConnectAvailability(true)).toEqual({ available: false, reason: 'notInThisBuild' });
  });
  test('config validation refuses the flag, and the CSP carries no relay origin', () => {
    const on = { ...TESTNET, features: { ...TESTNET.features, walletConnect: true } };
    expect(validateConfig(on)).toContain('features.walletConnect is not available in this build (spike S7)');
    expect(validateConfig(TESTNET)).toEqual([]);
    expect(buildCsp(TESTNET)).not.toMatch(/walletconnect/i);
  });
});

describe('bridge chain fields for the switch prompt', () => {
  test.each([
    ['chainName', '', 'bridge.chainName invalid'],
    ['chainName', 'x'.repeat(41), 'bridge.chainName invalid'],
    ['explorerUrl', 'http://sepolia.etherscan.io', 'bridge.explorerUrl must be https://'],
    ['explorerUrl', 'not a url', 'bridge.explorerUrl is not a URL'],
  ] as const)('%s = %s is refused', (field, value, issue) => {
    expect(validateConfig({ ...TESTNET, bridge: { ...TESTNET.bridge!, [field]: value } })).toContain(issue);
  });
});
