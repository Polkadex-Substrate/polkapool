// @vitest-environment happy-dom
// FR-C1 (Help answers) and FR-C4 (the "Is this the real app?" panel).
import { afterEach, expect, test } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import type { ReleaseInfo, ReleaseLoader } from '../../src/core/release/manifest.ts';
import { t, type CopyKey } from '../../src/copy/en.ts';
import { definitionListBreaches } from '../helpers/definitionLists.ts';

afterEach(() => cleanup());
const D = 'c'.repeat(64);
const build = { version: '0.1.0', commit: 'abc1234', network: TESTNET.id };
const panel = () => document.querySelector('[data-panel="real-app"]') as HTMLElement;
async function show(loaded: ReleaseInfo | null, net: Readonly<PolkadexNetworkConfig> = TESTNET) {
  let resolve!: (v: ReleaseInfo | null) => void;
  const loadRelease: ReleaseLoader = () => new Promise((r) => { resolve = r; });
  render(<HelpPage net={net} build={build} loadRelease={loadRelease} />);
  expect(panel().textContent).toContain(t('status.release.loading'));
  await act(async () => { resolve(loaded); await Promise.resolve(); });
}

const helpVars = { window: t('help.windowNone'), walletMin: '1 PDEX', protectionMax: '5%', poolFee: '0.3%', chain: 'Sepolia', direction: 'Polkadex testnet to Sepolia' };
test.each([
  ['help.q.poolShares', 'help.poolShares'],
  ['help.q.wallets', 'help.wallets'], ['help.q.times', 'help.timesNoDeadline'], ['help.q.usdtBack', 'help.usdtBack'], ['help.q.usdtLeft', 'help.usdtLeft'],
] as Array<[CopyKey, CopyKey]>)('Help answers %s', (q, a) => {
  render(<HelpPage net={TESTNET} />);
  const summary = screen.getByText(t(q, helpVars)); const item = summary.closest('details')!;
  expect(within(item).getByText(t(a, helpVars))).toBeTruthy();
});
test('the answers say what the app does, and name no unavailable state on their own', () => {
  expect(t('help.wallets')).toMatch(/WalletConnect is not available yet/);
  expect(t('help.wallets')).toMatch(/On a computer/); expect(t('help.wallets')).toMatch(/On a phone: open this page in the browser inside Nova Wallet/);
  expect(t('help.usdtBack', helpVars)).toContain('Pick "Polkadex testnet to Sepolia"'); expect(t('help.usdtBack', helpVars)).not.toMatch(/not available|next network upgrade/);
  expect(t('help.times', { window: t('help.window', { window: '24 hours' }) })).toMatch(/delivery window of 24 hours/);
  expect(t('help.usdtLeft')).toMatch(/stays in your Polkadex wallet/); expect(t('help.usdtLeft')).not.toMatch(/not available/);
});
test('without a network the panel is not drawn, so the page still works inside tests and fallbacks', () => {
  render(<HelpPage />); expect(panel()).toBeNull();
});
test('the panel shows the official address from config, the fingerprint and where releases are published; it never shows a content address', async () => {
  await show({ commit: 'abc1234', network: TESTNET.id, filesDigest: D });
  const p = panel();
  expect(within(p).getByText(t('help.real.title'))).toBeTruthy();
  expect(within(p).getByText(TESTNET.siteUrl)).toBeTruthy();
  expect(within(p).getByText(D)).toBeTruthy(); expect(within(p).getByText(t('status.release.match'))).toBeTruthy();
  expect(p.textContent).toContain(t('help.real.publishNone'));
  expect(p.textContent).not.toMatch(/\bcid\b|ipfs/i);
});
test('another build, or no manifest, is said plainly', async () => {
  await show({ commit: 'fff9999', network: TESTNET.id, filesDigest: D });
  expect(panel().textContent).toContain(t('status.release.mismatch', { commit: 'fff9999' }));
  cleanup(); await show(null);
  expect(panel().textContent).toContain(t('status.release.missing')); expect(within(panel()).queryByText(D)).toBeNull();
});
// #535: nobody is asked for a check they cannot do.
const NOTES = { ...TESTNET, release: { notesUrl: 'https://example.org/notes', publishUrl: null } };
test('without release notes the panel asks to check the address only, and keeps the fingerprint', async () => {
  await show({ commit: 'abc1234', network: TESTNET.id, filesDigest: D });
  expect(panel().textContent).toContain('Check this address before you approve.');
  expect(panel().textContent).not.toMatch(/release notes|compare|match the fingerprint/i);
  expect(within(panel()).getByText(D)).toBeTruthy(); expect(panel().textContent).toContain('Matches the running app.');
});
test('with release notes the panel still asks to check the address, and links the notes to compare with', async () => {
  await show({ commit: 'abc1234', network: TESTNET.id, filesDigest: D }, NOTES);
  expect(panel().textContent).toContain('Check this address before you approve.');
  expect(panel().textContent).toContain('Compare it with the published release notes.');
  const link = within(panel()).getByRole('link', { name: t('status.notes.link') });
  expect(link.getAttribute('href')).toBe('https://example.org/notes'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});
test.each([['another build', { commit: 'fff9999', network: TESTNET.id, filesDigest: D }], ['no manifest', null]] as const)('%s: there is nothing to compare, so it is not asked', async (_name, loaded) => {
  await show(loaded, NOTES);
  expect(panel().textContent).not.toContain('Compare it');
});
test('the published-releases location is a link only when config has one', async () => {
  await show(null, { ...TESTNET, release: { notesUrl: null, publishUrl: 'https://example.org/releases' } });
  const link = within(panel()).getByRole('link', { name: 'https://example.org/releases' });
  expect(link.getAttribute('href')).toBe('https://example.org/releases'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});
test('the panel is also reachable from the real-app question', () => {
  render(<HelpPage net={TESTNET} build={build} loadRelease={async () => null} />);
  expect(screen.getByText(t('help.q.realApp'))).toBeTruthy();
});

test('the Help page definition lists are valid markup (axe definition-list)', async () => {
  await show(null);
  expect(document.querySelectorAll('dl').length).toBeGreaterThan(0);
  expect(definitionListBreaches(document)).toEqual([]);
});

test('Help explains cancellation before review approval, in the wallet and after approval', () => {
  render(<HelpPage net={TESTNET} />);
  const item = screen.getByText('Can I cancel a swap?').closest('details')!;
  expect(item.textContent).toContain('Back');
  expect(item.textContent).toContain('If your wallet still needs your approval, you can cancel. Reject the request in your wallet. Nothing is sent until you approve.');
  expect(item.textContent).toContain('Once you approve a swap, you cannot reverse it.');
});

const shares = 'What do I get for adding to the pool?';
test('pool shares come immediately before risk and explain fees without promising a return (#227)', () => {
  render(<HelpPage net={TESTNET} />);
  const item = screen.getByText(shares).closest('details')!;
  expect(item.open).toBe(false);
  expect(item.nextElementSibling?.querySelector('summary')?.textContent).toBe(t('help.q.pool'));
  const answer = item.querySelector('p')!.textContent!;
  expect(answer).toContain('pool shares');
  expect(answer).toContain('0.3%');
  expect(answer).toMatch(/fee.*stays in the pool/);
  expect(answer).toMatch(/withdraw.*both tokens/i);
  expect(answer).toContain('how much people swap');
  expect(answer).toMatch(/price.*less.*held/i);
  expect(answer).toContain('You may get back less than you put in.');
  expect(answer).toMatch(/There are no other rewards today\.$/);
  expect(answer).not.toMatch(/\b(APY|APR|earn|profit)\b|more of both|guaranteed return|\{/i);
  expect(t('help.poolShares', { poolFee: '0.7%' })).toContain('0.7%');
  expect(t('help.poolShares', { poolFee: '0.7%' })).not.toContain('0.3%');
});

test.each(['/help', '/help?topic=other'])('an ordinary Help visit leaves answers closed at %s', (path) => {
  render(<MemoryRouter initialEntries={[path]}><HelpPage net={TESTNET} /></MemoryRouter>);
  expect(screen.getByText(shares).closest('details')!.open).toBe(false);
  expect(document.querySelector('details[open]')).toBeNull();
});
test('a direct link opens only the shares answer and focuses its disclosure', () => {
  render(<MemoryRouter initialEntries={['/help?topic=pool-shares']}><HelpPage net={TESTNET} /></MemoryRouter>);
  const summary = screen.getByText(shares);
  expect(document.activeElement).toBe(summary);
  expect([...document.querySelectorAll('details[open]')]).toEqual([summary.closest('details')]);
});
test('if the reader moved focus while Help loaded, opening the answer leaves focus alone', () => {
  const other = render(<button>Elsewhere</button>);
  other.getByRole('button').focus();
  render(<MemoryRouter initialEntries={['/help?topic=pool-shares']}><HelpPage net={TESTNET} /></MemoryRouter>);
  expect(screen.getByText(shares).closest('details')!.open).toBe(true);
  expect(document.activeElement).toBe(other.getByRole('button'));
});

test('Help groups the common tasks before release diagnostics', async () => {
  await show(null);
  const headings = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
  expect(screen.getByText(t('help.q.minimum', helpVars)).closest('details')!.nextElementSibling?.textContent).toBe('Swaps and pools');
  expect(headings).toEqual(['Getting started', 'Swaps and pools', 'Other networks', 'Support', t('help.real.title')]);
});

test('Move links to the focused Help answer without a reopening promise', () => {
  render(<MemoryRouter initialEntries={['/help?topic=move-closed']}><HelpPage net={TESTNET} /></MemoryRouter>);
  const summary = screen.getByText('Why is a move on hold?');
  expect(document.activeElement).toBe(summary);
  expect([...document.querySelectorAll('details[open]')]).toEqual([summary.closest('details')]);
  expect(summary.closest('details')!.textContent).toContain('Try again when the way is open and you can approve.');
});
