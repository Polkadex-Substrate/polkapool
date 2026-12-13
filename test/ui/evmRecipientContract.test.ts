// MON-4: one shared 20-byte validator at every entry point, plus the encoding
// boundary. A recipient that is a contract the move itself uses (the token
// gateway contract of the route, the underlying ERC-20, the ISMP host, or
// either pinned Sepolia token) is a 20-byte address but a certain loss: no
// wallet can claim tokens sent there. The review refuses it before anything
// is described, priced or signed, and the bridge chain refuses it again at
// the encoding boundary (createBridgeChain), whoever the caller is.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { evmRecipientProblem } from '../../src/core/bridge/evmAddress.ts';
import { createBridgeChain, type MovePlan } from '../../src/bridge/polkadex.ts';
import type { PolkadexClient } from '../../src/chain/client.ts';
import { TESTNET } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { t } from '../../src/copy/en.ts';
import { sepoliaToken } from '../helpers/sepoliaTokens.ts';
import { CONTRACT, ETH, TOKEN, moveSetup } from '../helpers/moveSetup.ts';

const contracts = [
  ['the route contract', CONTRACT], ['the underlying token', TOKEN], ['the ISMP host', SEPOLIA.host],
  ['the pinned tUSDT gateway', SEPOLIA.tokens.USDT], ['the pinned tUSDT ERC-20', sepoliaToken.USDT], ['the pinned PDEX contract', SEPOLIA.tokens.PDEX],
] as const;

describe('core: the shared recipient check', () => {
  test('a wallet address passes; a known contract in any letter case is named "contract"; wrong length stays a length problem', () => {
    expect(evmRecipientProblem(ETH, [CONTRACT])).toBeNull();
    expect(evmRecipientProblem(CONTRACT.toUpperCase().replace('0X', '0x'), [CONTRACT])).toBe('contract');
    expect(evmRecipientProblem(SEPOLIA.host.toLowerCase(), [SEPOLIA.host])).toBe('contract');
    expect(evmRecipientProblem(`0x${'00'.repeat(12)}${CONTRACT.slice(2)}`, [CONTRACT])).toBe('length');
  });
});

describe('the review refuses a contract as the Ethereum recipient', () => {
  test.each(contracts)('%s, before anything is described, priced or signed', async (_name, value) => {
    const f = moveSetup(); f.c.setForm({ direction: 'out', recipient: value }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.evmRecipientContract' });
    expect(f.chain.describe).not.toHaveBeenCalled(); expect(f.chain.fee).not.toHaveBeenCalled(); expect(f.chain.send).not.toHaveBeenCalled(); f.c.stop();
  });
  test.each(contracts)('%s, in the one-approval sell batch', async (_name, value) => {
    const f = moveSetup({ sell: true }); f.c.setForm({ recipient: value }); await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.evmRecipientContract' });
    expect(f.chain.describeSell).not.toHaveBeenCalled(); expect(f.chain.sellFee).not.toHaveBeenCalled(); expect(f.chain.sendSell).not.toHaveBeenCalled(); f.c.stop();
  });
  test('a PDEX move also refuses the copied Sepolia tUSDT token in uppercase', async () => {
    const f = moveSetup({ route: { asset: 'PDEX', assetId: '0', contract: sepoliaToken.PDEX, localDecimals: 12, evmDecimals: 18 } });
    vi.mocked(f.evm.checkRoute).mockResolvedValue(sepoliaToken.PDEX);
    f.c.setForm({ direction: 'out', asset: 'PDEX', recipient: sepoliaToken.USDT.toUpperCase().replace('0X', '0x'), text: '1' });
    await f.c.review();
    expect(f.c.getSnapshot()).toMatchObject({ review: null, error: 'move.evmRecipientContract' });
    expect(f.chain.fee).not.toHaveBeenCalled();
    expect(f.chain.describe).not.toHaveBeenCalled();
    f.c.stop();
  });
  test('Sepolia-only addresses do not become reserved on an unrelated chain', async () => {
    const f = moveSetup({ bridge: { chainId: 1 } });
    f.c.setForm({ direction: 'out', recipient: sepoliaToken.USDT });
    await f.c.review();
    expect(f.c.getSnapshot().review?.recipient).toBe(sepoliaToken.USDT);
    f.c.stop();
  });
  test('a wallet address still reviews', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out', recipient: ETH }); await f.c.review();
    expect(f.c.getSnapshot().error).toBeNull(); expect(f.c.getSnapshot().review?.recipient).toBe(ETH); f.c.stop();
  });
  test('the copy says it is a contract, that nothing was sent, and what to enter', () => {
    expect(t('move.evmRecipientContract')).toMatch(/contract/); expect(t('move.evmRecipientContract')).toMatch(/nothing was sent/i);
    expect(t('move.evmRecipientContract')).toMatch(/wallet address/);
  });
});

describe('the bridge chain refuses a configured contract at the encoding boundary', () => {
  const plan = (recipient: string): MovePlan => ({ assetId: '777001', destination: { Evm: 11155111 }, recipient, amount: 1n, timeout: 0, relayerFee: 0n, callData: null });
  const swap = { from: 'Native', to: { WithId: '777001' } } as never;
  test.each([SEPOLIA.host, SEPOLIA.tokens.USDT, sepoliaToken.USDT, SEPOLIA.tokens.PDEX.toUpperCase().replace('0X', '0x')])('%s is never built, priced or signed', async (value) => {
    const built = vi.fn(() => ({ method: { toHex: () => '0x4800' }, paymentInfo: async () => ({ partialFee: 1 }) }));
    const api: any = { tx: { hyperFungibleToken: { send: built }, utility: { batchAll: vi.fn() } } };
    const chain = createBridgeChain({ api: () => api, network: TESTNET, state: () => 'connected' } as unknown as PolkadexClient);
    expect(() => chain.describe(plan(value))).toThrow('move.evmRecipientContract');
    await expect(chain.fee(plan(value), 'sender')).rejects.toThrow('move.evmRecipientContract');
    expect(() => chain.send(plan(value), '0x4800', { address: 'sender', signer: {} }, { emit() {} })).toThrow('move.evmRecipientContract');
    expect(() => chain.describeSell!({ swap, move: plan(value) })).toThrow('move.evmRecipientContract');
    expect(built).not.toHaveBeenCalled(); expect(api.tx.utility.batchAll).not.toHaveBeenCalled();
  });
});

describe('one shared validator', () => {
  // Every place an Ethereum address enters a move or is encoded reads it through
  // src/core/bridge/evmAddress.ts; no other module rolls its own 40-hex check
  // except configuration validation and an explorer link builder (display only).
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]);
  const src = files('src').filter((p) => /\.tsx?$/.test(p));
  test('the entry points and the boundary import it', () => {
    for (const p of ['src/features/bridge/controller.ts', 'src/features/bridge/history.ts', 'src/features/bridge/journey.ts', 'src/bridge/polkadex.ts']) {
      expect(readFileSync(p, 'utf8'), p).toMatch(/from '(\.\.\/)+core\/bridge\/evmAddress\.ts'/);
    }
  });
  test('no other 40-hex address check in src', () => {
    const own = src.filter((p) => /\{40\}/.test(readFileSync(p, 'utf8'))).map((p) => p.replaceAll('\\', '/')).sort();
    expect(own).toEqual(['src/config/validate.ts', 'src/core/bridge/evmAddress.ts', 'src/features/bridge/explorer.ts']);
  });
});
