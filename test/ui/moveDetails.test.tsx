// @vitest-environment happy-dom
// NFR-12 phishing resistance: the contract addresses of a transfer (the token
// gateway, the Ethereum token, the network host) are under a "Details"
// disclosure with block explorer links built from the network's own config
// (Sepolia Etherscan here, Etherscan for a mainnet config), and every address
// the review or the progress view shows has a copy button whose accessible
// name contains its visible text.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../src/copy/en.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { explorerAddressUrl, explorerTxUrl } from '../../src/features/bridge/explorer.ts';
import { AddressLine } from '../../src/features/bridge/AddressLine.tsx';
import { CONTRACT, ETH, TOKEN, ALICE } from '../helpers/moveSetup.ts';
import { flush } from '../helpers/fakeSession.ts';
import { connectPolkadex, mountApp, settle } from '../helpers/mountApp.tsx';
import { pickDirection } from '../helpers/direction.ts';

let written: string[] = [], clipboardFails = false;
beforeEach(() => { written = []; clipboardFails = false; });
// user-event installs its own clipboard when it is set up, so the stub goes in after that.
function setup() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { if (clipboardFails) throw new Error('denied'); written.push(s); } } });
  return user;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const MAINNET_LIKE = { ...TESTNET, bridge: { ...SEPOLIA, explorerUrl: 'https://etherscan.io', explorerName: 'Etherscan' } };

async function openReview(net = TESTNET, direction: 'in' | 'out' = 'in', token: string = TOKEN, recipient = ETH) {
  const m = mountApp({ net }); await settle(m); const user = setup();
  vi.spyOn(EvmBridge.prototype, 'checkRoute').mockResolvedValue(token);
  const quote = await EvmBridge.prototype.quote({} as never, ETH, ETH, 1n);
  vi.mocked(EvmBridge.prototype.quote).mockResolvedValue({ ...quote, token });
  await user.click(screen.getByRole('button', { name: t('move.across') })); await connectPolkadex(user);
  await user.selectOptions(screen.getByLabelText(/^To (Sepolia|Polkadex testnet)$/), 'USDT');
  if (direction === 'out') {
    await pickDirection(user, 'out');
    await user.type(screen.getByLabelText(t('move.recipient', { chain: 'Sepolia' })), recipient);
  }
  await user.click(await screen.findByRole('button', { name: t('move.connectEthereum') })); await act(async () => { await flush(); });
  await user.type(screen.getByLabelText(t('move.amount', { asset: 'tUSDT' })), '1');
  await user.click(screen.getByRole('button', { name: t('move.review') }));
  const dialog = await screen.findByRole('dialog');
  return { m, user, dialog };
}
const detailsOf = (dialog: HTMLElement) => dialog.querySelector('details')!;

test.each([['in', ETH], ['out', ALICE]] as const)('the %s disclosure identifies the source wallet and keeps each contract distinct', async (direction, sender) => {
  const { dialog } = await openReview(TESTNET, direction);
  const details = detailsOf(dialog);
  expect(details.querySelector('summary')?.textContent).toBe('Details for this step');
  for (const [label, address] of [
    ['The contract for the token gateway', CONTRACT], ['Token contract on Ethereum', TOKEN],
    ['Contract for the network host', SEPOLIA.host], ['Wallet you use for this step', sender],
  ] as const) {
    expect(within(details).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent).toContain(address);
  }
});

test('the gateway, the Ethereum token and the host are under Details, each with an explorer link from the config', async () => {
  const { dialog } = await openReview();
  const d = within(detailsOf(dialog));
  for (const [label, address] of [[t('move.contract'), CONTRACT], [t('move.detailsToken'), TOKEN], [t('move.detailsHost'), SEPOLIA.host]] as const) {
    const row = d.getByText(label).closest('div')!;
    expect(row.textContent).toContain(address);
    const link = within(row).getByRole('link', { name: t('move.explorerLink', { address, explorer: 'Sepolia Etherscan' }) });
    expect(link.getAttribute('href')).toBe(`https://sepolia.etherscan.io/address/${address}`);
    expect(link.textContent).toBe('Sepolia Etherscan');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer'); expect(link.getAttribute('target')).toBe('_blank');
  }
  // They are inside the disclosure, not in the always-open summary rows.
  const outside = within(dialog).getAllByText(CONTRACT).filter((n) => !detailsOf(dialog).contains(n));
  expect(outside).toHaveLength(0);
});

test('a mainnet-style config links to Etherscan, not Sepolia Etherscan: the links follow the network config', async () => {
  const { dialog } = await openReview(MAINNET_LIKE as never);
  const row = within(detailsOf(dialog)).getByText(t('move.detailsHost')).closest('div')!;
  const link = within(row).getByRole('link');
  expect(link.getAttribute('href')).toBe(`https://etherscan.io/address/${SEPOLIA.host}`);
  expect(link.textContent).toBe('Etherscan');
  expect(dialog.innerHTML).not.toContain('sepolia.etherscan.io');
});

test('a move out shows the same details, and an Ethereum recipient gets a link too', async () => {
  const { dialog } = await openReview(TESTNET, 'out');
  const d = within(detailsOf(dialog));
  expect(d.getByText(t('move.detailsToken')).closest('div')!.textContent).toContain(TOKEN);
  expect(d.getByText(t('move.detailsHost')).closest('div')!.textContent).toContain(SEPOLIA.host);
  const recipient = within(dialog).getByText(t('move.receivingWallet')).closest('div')!;
  expect(within(recipient).getByRole('link', { name: t('move.explorerLink', { address: ETH, explorer: 'Sepolia Etherscan' }) }).getAttribute('href')).toBe(`https://sepolia.etherscan.io/address/${ETH}`);
});

test('every address in the review has a Copy button whose accessible name contains its visible text; it copies the address and says so', async () => {
  const { dialog, user } = await openReview();
  const buttons = within(dialog).getAllByRole('button', { name: /^Copy address / });
  const copied = buttons.map((b) => b.getAttribute('aria-label')!.slice('Copy address '.length)).sort();
  expect(copied).toEqual([CONTRACT, ETH, TOKEN, SEPOLIA.host, ALICE].sort());
  for (const b of buttons) {
    expect(b.textContent).toBe(t('move.copy'));
    expect(b.getAttribute('aria-label')!.toLowerCase()).toContain(b.textContent!.toLowerCase());
  }
  await user.click(within(dialog).getByRole('button', { name: t('move.copyAddress', { address: CONTRACT }) }));
  expect(written).toEqual([CONTRACT]);
  expect(within(dialog).getByRole('status', { name: t('move.addressCopyStatus', { address: CONTRACT }) }).textContent).toBe(t('move.copied'));
});

test('a copy that the browser refuses says so and asks for a manual copy', async () => {
  const { dialog, user } = await openReview();
  clipboardFails = true;
  await user.click(within(dialog).getByRole('button', { name: t('move.copyAddress', { address: TOKEN }) }));
  expect(within(dialog).getByText(t('move.copyFailed'))).toBeTruthy();
  expect(written).toEqual([]);
});

// M31 integration characterizations after the address-copy acceptance cases passed.
test('review fallback selects each complete wallet or contract address without confirming or sending the transfer', async () => {
  const { m, dialog, user } = await openReview(); detailsOf(dialog).open = true; clipboardFails = true;
  for (const address of [ALICE, CONTRACT, TOKEN, SEPOLIA.host, ETH]) {
    await user.click(within(dialog).getByRole('button', { name: t('move.copyAddress', { address }) }));
    const field = within(dialog).getByRole('textbox', { name: t('move.addressField', { address }) }) as HTMLTextAreaElement;
    expect(field.readOnly).toBe(true); expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(address);
    expect(document.activeElement).toBe(field); await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: t('move.copyAddress', { address }) }));
  }
  expect(screen.getByRole('dialog')).toBe(dialog); expect(written).toEqual([]);
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test.each(['resolve', 'reject'] as const)('closing and reopening review discards a contract copy that later %ss', async (outcome) => {
  const { m, dialog, user } = await openReview(); detailsOf(dialog).open = true;
  let resolve!: () => void, reject!: (reason: Error) => void;
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(() => new Promise<void>((ok, fail) => { resolve = ok; reject = fail; }));
  await user.click(within(dialog).getByRole('button', { name: t('move.copyAddress', { address: TOKEN }) }));
  await user.keyboard('{Escape}'); expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByRole('button', { name: t('move.review') })); const next = await screen.findByRole('dialog');
  detailsOf(next).open = true; const close = within(next).getByRole('button', { name: t('wallet.close') }); close.focus();
  await act(async () => { if (outcome === 'resolve') resolve(); else reject(new Error('denied')); });
  expect(document.activeElement).toBe(close); expect(within(next).getByRole('status', { name: t('move.addressCopyStatus', { address: TOKEN }) }).textContent).toBe('');
  expect(within(next).queryByRole('textbox')).toBeNull();
  expect(m.f.sent).toHaveLength(0); expect(m.chain.send).not.toHaveBeenCalled(); expect(m.send).not.toHaveBeenCalled();
});

test('AddressLine alone: no clipboard in the browser is a refused copy, and a non-Ethereum address is never linked', async () => {
  const user = setup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  render(<AddressLine address={ALICE} explorer={{ url: 'https://etherscan.io', name: 'Etherscan' }} />);
  expect(screen.queryByRole('link')).toBeNull();
  await user.click(screen.getByRole('button', { name: t('move.copyAddress', { address: ALICE }) }));
  expect(screen.getByText(t('move.copyFailed'))).toBeTruthy();
  cleanup();
  render(<AddressLine address={ETH} explorer={null} />);
  expect(screen.queryByRole('link')).toBeNull();
});

test('the progress view of a move has a Copy button for the recipient and its source link follows the config', async () => {
  const { m, user, dialog } = await openReview(MAINNET_LIKE as never);
  await user.click(within(dialog).getByRole('button', { name: t('move.confirm') })); await act(async () => { await flush(); });
  const progress = (await screen.findByRole('heading', { name: t('move.progressTitle') })).closest('.move-progress') as HTMLElement;
  expect(within(progress).getByRole('button', { name: t('move.copyAddress', { address: ALICE }) })).toBeTruthy();
  expect(m.services().move).not.toBeNull();
  const tx = within(progress).getByRole('link', { name: t('move.viewSource', { explorer: MAINNET_LIKE.bridge.explorerName }) });
  expect(tx.getAttribute('href')).toMatch(/^https:\/\/etherscan\.io\/tx\/0x[0-9a-f]{64}$/);
  expect(tx.getAttribute('rel')).toBe('noopener noreferrer');
});

test('explorer URLs: address and transaction paths from the config, only for well-formed hex', () => {
  expect(explorerAddressUrl(SEPOLIA, ETH)).toBe(`https://sepolia.etherscan.io/address/${ETH}`);
  expect(explorerAddressUrl({ explorerUrl: 'https://etherscan.io/' }, ETH)).toBe(`https://etherscan.io/address/${ETH}`);
  expect(explorerAddressUrl(SEPOLIA, ALICE)).toBeNull();
  expect(explorerAddressUrl(SEPOLIA, '0x12')).toBeNull();
  const tx = `0x${'ab'.repeat(32)}`;
  expect(explorerTxUrl(SEPOLIA, tx)).toBe(`https://sepolia.etherscan.io/tx/${tx}`);
  expect(explorerTxUrl(SEPOLIA, 'nope')).toBeNull();
});

test('the explorer name is required config for a network with a bridge', () => {
  expect(validateConfig(TESTNET)).toEqual([]);
  expect(validateConfig({ ...TESTNET, bridge: { ...SEPOLIA, explorerName: ' ' } })).toContain('bridge.explorerName invalid');
  expect(SEPOLIA.explorerName).toBe('Sepolia Etherscan');
});

test('when the Ethereum token address is the gateway itself (as for a PDEX move), Details lists that address once and says the token is the same contract (M10 review L6)', async () => {
  const { dialog } = await openReview(TESTNET, 'in', CONTRACT);
  const details = detailsOf(dialog), d = within(details);
  expect(d.getAllByRole('link', { name: t('move.explorerLink', { address: CONTRACT, explorer: 'Sepolia Etherscan' }) })).toHaveLength(1);
  const row = d.getByText(t('move.detailsToken')).closest('div')!;
  expect(within(row).getByText(t('move.detailsTokenSame'))).toBeTruthy();
  expect(row.textContent).not.toContain(CONTRACT);
});

// Integration characterization after the shared focus-trap regressions passed.
test('outgoing review wraps from the heading to Back, the last enabled control, while the pasted recipient is unconfirmed', async () => {
  const { user, dialog } = await openReview(TESTNET, 'out', TOKEN, `0x${'34'.repeat(20)}`);
  const confirm = within(dialog).getByRole('button', { name: t('move.confirm') }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  const back = within(dialog).getByRole('button', { name: t('swap.cancel') });
  within(dialog).getByRole('heading').focus(); await user.tab({ shift: true });
  expect(document.activeElement).toBe(back);
  // Forward from Back wraps to the first tab stop: the icon Close control (the heading is not a tab stop).
  await user.tab(); expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: t('wallet.close') }));
});
