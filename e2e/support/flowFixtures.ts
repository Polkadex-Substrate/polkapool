// Fixtures for the swap and pool flows: the stateful fake chain (one ledger,
// seeded with the PDEX/tUSDT pool and a funded account) serves every socket,
// and an injected wallet holds that account. The wallet's key stays in this
// test process: the page only gets an extension whose signer calls back here
// (page.exposeFunction), so no key is ever in the page or in a build.
import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { COPY, t } from '../../src/copy/en.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { amountText, shortAddress } from '../../src/features/swap/format.ts';
import { loadFixture, type ChainFixture } from './fakeChain.ts';
import { defaultSeed, FakeNode } from './fakeNode.ts';
import { test as base, expect } from './fixtures.ts';
import { e2eWallet, E2E_ACCOUNT_NAME, EXTENSION_KEY, injectWallet, SIGN_BRIDGE, type E2eWallet } from './wallet.ts';

const FIXTURE = loadFixture(fileURLToPath(new URL('../../', import.meta.url)));
/** Block time of the fake chain: quotes stay fresh (the app re-quotes on every head) without slowing the run. */
export const BLOCK_MS = 1500;

export interface FlowOptions {
  chainFixture: ChainFixture;
  poolShares: boolean;
  /** The test account's PDEX (free) and tUSDT, when a test needs other amounts than the seed's. */
  funds: { free?: bigint; usdt?: bigint };
  blockTimeMs: number;
  returnsSignedTransaction: boolean;
}

export const test = base.extend<{ wallet: E2eWallet; node: FakeNode } & FlowOptions>({
  chainFixture: [FIXTURE, { option: true }],
  poolShares: [true, { option: true }],
  funds: [{}, { option: true }],
  blockTimeMs: [BLOCK_MS, { option: true }],
  // Test gap 2: playwright.config.ts runs flows.spec.ts a second time with this on.
  returnsSignedTransaction: [false, { option: true }],
  wallet: [async ({ page, chainFixture, returnsSignedTransaction }, use) => {
    const wallet = await e2eWallet(chainFixture, { returnsSignedTransaction });
    await page.exposeFunction(SIGN_BRIDGE, (payload: Parameters<E2eWallet['signPayload']>[0]) => wallet.signPayload(payload));
    await page.addInitScript(injectWallet, { address: wallet.address, name: E2E_ACCOUNT_NAME, bridge: SIGN_BRIDGE, key: EXTENSION_KEY });
    await use(wallet);
  }, { auto: true }],
  node: [async ({ chain, wallet, chainFixture, poolShares, funds, blockTimeMs }, use) => {
    const node = new FakeNode(chainFixture, { seed: defaultSeed(wallet.publicKey, { poolShares, ...funds }), blockTimeMs });
    chain.attach = (send) => node.connect(send);
    await use(node);
    node.stop();
  }, { auto: true }],
});

export { expect };

export const NET = TESTNET;
export const pdex = (v: bigint, round: 'down' | 'up' = 'down'): string => amountText(NET, v, 'PDEX', round);
export const usdt = (v: bigint, round: 'down' | 'up' = 'down'): string => amountText(NET, v, 'USDT', round);

/** Connects the injected wallet from the header and waits until its account is in use. */
export async function connectWallet(page: Page, wallet: E2eWallet): Promise<void> {
  const banner = page.getByRole('banner');
  await banner.getByRole('button', { name: COPY['wallet.connectWallet'] }).click();
  await page.getByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }).click();
  await expect(banner.getByRole('button', { name: shortAddress(wallet.address) })).toBeVisible();
  // The picker must close by itself once an account is in use (it stays open only to pick among
  // several); no manual dismissal here, so a regression in that auto-close fails this step.
  await expect(page.getByRole('group', { name: COPY['wallet.yourAccounts'] })).toHaveCount(0);
}

/** The "In your wallet" line under a token panel, for an exact amount. */
export function balanceLine(page: Page, text: string) {
  return page.getByText(t('swap.balance', { amount: text }), { exact: true });
}
