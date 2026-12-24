// @vitest-environment happy-dom
// The bridge screens take the Ethereum side from the network config (#110, S10-3), so Ethereum mainnet needs settings and
// a review, not new code. The network and the addresses here are made up. Mainnet routes stay refused by validateConfig.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as bridgeConfig from '../../src/config/bridge.ts';
import { MAINNET, TESTNET, type PolkadexNetworkConfig } from '../../src/config/networks.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { EvmBridge } from '../../src/bridge/evm.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { WalletBalances } from '../../src/ui/WalletBalances.tsx';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { hash, ETH, moveSetup } from '../helpers/moveSetup.ts';
import { savedMove } from '../helpers/savedMove.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const { SEPOLIA, bridgeContracts } = bridgeConfig;
const at = (c: string) => `0x${c.repeat(40)}` as `0x${string}`;
const tokens = { PDEX: at('a'), USDT: at('b') };
const walletTokens = {
  chainId: 1,
  PDEX: { address: at('a'), bridgeContract: at('a'), symbol: 'PDEX', decimals: 12 },
  USDT: { address: at('c'), bridgeContract: at('b'), symbol: 'USDT', decimals: 6 },
};
const ETHEREUM = { ...SEPOLIA, chainId: 1, chainName: 'Ethereum', explorerUrl: 'https://etherscan.io', explorerName: 'Etherscan', host: at('d'), tokens, walletTokens };
const NET = { isTestnet: false, assets: { ...TESTNET.assets, USDT: { ...TESTNET.assets.USDT!, symbol: 'USDT' } } };
const setup = () => { const f = moveSetup({ bridge: ETHEREUM, net: NET }); f.provider.request.mockImplementation(async ({ method }) => (method === 'eth_chainId' ? '0x1' : [ETH])); return f; };
const word = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;

test('balances are read from the wallet tokens of the configured network', async () => {
  const asked: unknown[] = [];
  const evm = new EvmBridge(ETHEREUM, async (method, params) => {
    if (method === 'eth_chainId') return '0x1';
    if (method === 'eth_getBalance') return '0x5';
    asked.push((params as [{ to: string }])[0].to); return word(BigInt(asked.length));
  });
  expect(await evm.walletBalances(ETH)).toEqual({ pdex: 1n, usdt: 2n, gas: 5n });
  expect(asked).toEqual([at('a'), at('c')]);
});

test('the wallet panel names the configured network, its tokens and its explorer', async () => {
  const f = setup(); await f.c.connect(f.provider);
  vi.spyOn(f.evm, 'walletBalances').mockResolvedValue({ pdex: 3n * 10n ** 12n, usdt: 1_250_000n, gas: 5n * 10n ** 17n });
  const svc = { net: f.net, move: f.c, swap: null, pool: null, session: null, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const { container } = render(<WalletBalances svc={svc} address={null} onMove />);
  await waitFor(() => expect(container.textContent).toContain('1.25'));
  expect(screen.getByRole('heading', { name: 'Ethereum' })).toBeTruthy();
  expect(container.textContent!.replace(/\u00a0/g, ' ')).toContain('3 PDEX');
  expect([...container.querySelectorAll('a')].map((a) => a.href)).toEqual([`https://etherscan.io/token/${at('a')}?a=${ETH}`, `https://etherscan.io/token/${at('c')}?a=${ETH}`, `https://etherscan.io/address/${ETH}`]);
  expect(container.innerHTML).not.toMatch(/sepolia|tUSDT/i); f.c.stop();
});

test('a delivered move offers the token of the configured network, and the wallet is asked on that network only', async () => {
  const f = setup(); await f.c.connect(f.provider); f.provider.request.mockClear();
  const saved = savedMove({ state: 'delivered' }), record = { ...saved, route: { ...saved.route, contract: tokens.USDT } };
  const svc = { net: f.net, hash, factories: { now: () => 1000 } } as unknown as AppServicesValue;
  const { container } = render(<MemoryRouter><MoveProgress svc={svc} c={f.c} record={record} /></MemoryRouter>);
  expect(screen.getByText('USDT contract on Ethereum')).toBeTruthy();
  expect(screen.getByText(at('c')).closest('dd')!.querySelector('a')!.href).toBe(`https://etherscan.io/address/${at('c')}`);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add to wallet' })); });
  expect(f.provider.request.mock.calls).toEqual([[{ method: 'eth_chainId' }],
    [{ method: 'wallet_watchAsset', params: { type: 'ERC20', options: { address: at('c'), symbol: 'USDT', decimals: 6 } } }]]);
  f.provider.request.mockClear(); f.provider.request.mockResolvedValueOnce('0xaa36a7');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add to wallet' })); });
  expect(f.provider.request).toHaveBeenCalledTimes(1);
  expect(container.innerHTML).not.toMatch(/sepolia/i); f.c.stop();
});

test('Help explains the import on any network with a bridge, and quotes the test measurements only on Sepolia', () => {
  const net = { ...MAINNET, ...NET, label: 'Polkadex', bridge: ETHEREUM } as unknown as PolkadexNetworkConfig;
  const { container } = render(<HelpPage net={net} />);
  expect(screen.getByText('I moved tokens to Ethereum but my wallet does not show them').closest('details')!.textContent).toContain('choose Ethereum and the receiving account');
  expect(container.textContent).not.toMatch(/Sepolia|tUSDT|19 Dec 2026/);
});

test('no contract of the configured network can receive a move, the USDT token itself included', () => {
  expect(bridgeContracts(ETHEREUM)).toEqual([at('d'), at('a'), at('b'), at('c')]);
  expect(bridgeContracts(SEPOLIA)).toEqual([SEPOLIA.host, SEPOLIA.tokens.PDEX, SEPOLIA.tokens.USDT, '0xefead3fd6e56a1721789eef2f23865d137f4ae69']);
});

test.each([
  ['another network', { chainId: 5 }], ['a missing token', { PDEX: undefined }], ['a symbol that is not text', { USDT: { ...walletTokens.USDT, symbol: 7 } }],
  ['a PDEX that is not its bridge contract', { PDEX: { ...walletTokens.PDEX, address: at('e') } }], ['one address for both tokens', { USDT: { ...walletTokens.USDT, address: at('A') } }],
  ['the bridge host as a token', { USDT: { ...walletTokens.USDT, address: at('D') } }], ['a token of another bridge contract', { USDT: { ...walletTokens.USDT, bridgeContract: at('e') } }], ['no address', { USDT: { ...walletTokens.USDT, address: '0x' } }],
  ['a zero address', { PDEX: { ...walletTokens.PDEX, address: at('0') } }], ['no symbol', { USDT: { ...walletTokens.USDT, symbol: ' ' } }], ['a symbol a wallet refuses', { USDT: { ...walletTokens.USDT, symbol: 'TWELVE-CHARS' } }],
  ['decimals out of range', { PDEX: { ...walletTokens.PDEX, decimals: 31 } }], ['decimals that are not whole', { PDEX: { ...walletTokens.PDEX, decimals: 6.5 } }],
] as const)('wallet tokens with %s are refused in the config', (_name, patch) => {
  const problems = (w: unknown) => validateConfig({ ...TESTNET, bridge: { ...ETHEREUM, walletTokens: w } } as PolkadexNetworkConfig).filter((p) => p.startsWith('bridge.walletTokens'));
  expect(problems(walletTokens)).toEqual([]);
  expect(problems({ ...walletTokens, ...patch })).toEqual(['bridge.walletTokens invalid']);
});

test('a mainnet bridge is still refused: its addresses and a review come first', () => {
  expect(validateConfig({ ...MAINNET, trial: null, bridge: ETHEREUM } as unknown as PolkadexNetworkConfig)).toEqual(['only Sepolia testnet routes are configured']);
});

test('the same address in other letter case is the same bridge contract', () => {
  const mixed = { ...ETHEREUM, tokens: { PDEX: at('A'), USDT: at('B') } };
  expect(validateConfig({ ...TESTNET, bridge: mixed } as PolkadexNetworkConfig).filter((p) => p.startsWith('bridge.'))).toEqual([]);
  expect(bridgeConfig.walletToken(mixed, 'USDT')).toBe(walletTokens.USDT);
});

test('Help leaves out the import answer when the wallet tokens belong to another route', () => {
  const net = { ...MAINNET, ...NET, label: 'Polkadex', bridge: { ...ETHEREUM, tokens: { ...tokens, USDT: at('e') } } } as unknown as PolkadexNetworkConfig;
  render(<HelpPage net={net} />);
  expect(screen.queryByText('I moved tokens to Ethereum but my wallet does not show them')).toBeNull();
});

test('a wallet known to be on another network is not asked at all', async () => {
  const f = setup(); await f.c.connect(f.provider);
  f.provider.request.mockClear(); (f.events.get('chainChanged') as unknown as (id: string) => void)('0x5');
  expect(f.c.getSnapshot().evmWrongChain).toBe(true);
  await f.c.watchToken('USDT');
  expect(f.provider.request).not.toHaveBeenCalled(); f.c.stop();
});
