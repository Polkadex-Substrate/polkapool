// @vitest-environment happy-dom
// UI-9: Help names the move-out state through the same directionView call as Status, says only what the app does,
// and renders no sentence that needs a chain name when the network has no move configuration.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { TESTNET_FLAGS } from '../../src/config/flags.ts';
import * as services from '../../src/ui/AppServices.tsx';
import type { StatusState } from '../../src/core/status/statusFile.ts';
import { t } from '../../src/copy/en.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const verified = (off: string[] = []): StatusState => ({ kind: 'verified', body: { v: 1, network: 'polkadex-testnet', seq: 1, issuedAt: 1, expiresAt: 2, mode: off.length ? 'maintenance' : 'normal', off, messageKey: null } as never });
function help(o: { net?: Readonly<PolkadexNetworkConfig>; capable?: boolean | null; allowed?: boolean; status?: StatusState }) {
  const net = o.net ?? TESTNET, capable = o.capable === undefined ? true : o.capable;
  vi.spyOn(services, 'useAppServices').mockReturnValue({ net, session: capable === null ? null : { bridge: { ready: () => capable } },
    status: { getSnapshot: () => o.status ?? verified(), allows: () => o.allowed ?? true } } as never);
  render(<HelpPage net={net} />);
}
const answer = (q: string) => screen.getByText(q).closest('details')!;
const text = (q: string) => answer(q).textContent!;
const vars = { chain: 'Sepolia' };

test('moves open: the wallets answer has two paragraphs, both USDT answers say open now, and nothing says not available', () => {
  help({});
  expect(answer(t('help.q.wallets')).querySelectorAll('p')).toHaveLength(2);
  expect(text(t('help.q.wallets'))).toContain(t('help.walletsMove', vars));
  for (const q of [t('help.q.usdtLeft'), t('help.q.usdtBack', { walletMin: '1 PDEX' })]) {
    expect(text(q)).toContain(t('help.moveOut.open', vars)); expect(text(q)).not.toMatch(/not available/);
  }
  expect(text(t('help.q.usdtBack'))).not.toContain(t('help.usdtStays'));
  expect(document.body.textContent).not.toContain('{');
});

test('the status file switching moves out off: paused right now, and your USDT stays', () => {
  help({ allowed: false, status: verified(['moveOut']) });
  for (const q of [t('help.q.usdtLeft'), t('help.q.usdtBack')]) expect(text(q)).toContain(t('help.moveOut.paused', vars));
  expect(text(t('help.q.usdtBack'))).toContain(t('help.usdtStays')); expect(text(t('help.q.usdtBack'))).toContain('paused');
});

test.each([
  ['a runtime that is not capable', { capable: false }, 'help.moveOut.upgrade'],
  ['no connection yet', { capable: null }, 'help.moveOut.connecting'],
  ['the flag off in this build', { net: { ...TESTNET, features: { ...TESTNET_FLAGS, moveOut: false } } }, 'help.moveOut.off'],
] as const)('%s', (_n, o, key) => {
  help(o);
  expect(text(t('help.q.usdtLeft'))).toContain(t(key, vars)); expect(text(t('help.q.usdtBack'))).toContain(t('help.usdtStays'));
});

test('without a move configuration Help renders help.moveOut.none only, and no chain name or brace', () => {
  help({ net: { ...TESTNET, bridge: null } });
  expect(answer(t('help.q.wallets')).querySelectorAll('p')).toHaveLength(1);
  expect(text(t('help.q.usdtBack'))).toBe(`${t('help.q.usdtBack')}${t('help.moveOut.none')}`);
  expect(document.body.textContent).not.toMatch(/\{|Sepolia/);
});

test('Help without any services still renders and names no chain', () => {
  vi.spyOn(services, 'useAppServices').mockReturnValue(null);
  render(<HelpPage net={TESTNET} />);
  expect(text(t('help.q.usdtLeft'))).toContain(t('help.moveOut.connecting', vars));
  cleanup(); render(<HelpPage />);
  expect(text(t('help.q.usdtLeft'))).toContain(t('help.moveOut.none'));
});
