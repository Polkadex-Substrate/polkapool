// @vitest-environment happy-dom
// Testnet bridge sends use timeout 0 (chain team, 2026-11-08). In Hyperbridge
// 0 means no timeout: a transfer cannot expire and is never refunded by
// timeout. The app says so honestly: no expiry detection, no "expired" state,
// no refund-by-timeout path, and Help and support for a transfer that has not
// arrived. The launch requirement is 0 for token transfers (#245).
// Issue 159: that text names the Ethereum daily limit only for a transfer to Ethereum where the Ethereum contracts have the daily payout cap.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { TESTNET } from '../../src/config/networks.ts';
import { SEPOLIA } from '../../src/config/bridge.ts';
import { validateConfig } from '../../src/config/validate.ts';
import { sendCall } from '../../src/bridge/abi.ts';
import { deliveryWindowElapsed } from '../../src/features/bridge/shared.ts';
import { MoveProgress } from '../../src/features/bridge/MoveRecords.tsx';
import type { MoveController, MoveRecord, MoveSnapshot } from '../../src/features/bridge/controller.ts';
import { HelpPage } from '../../src/features/help/HelpPage.tsx';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import { supportCodeOf } from '../../src/core/activity/activity.ts';
import { COPY, t } from '../../src/copy/en.ts';
import type { AppServicesValue } from '../../src/ui/AppServices.tsx';
import { moveSetup } from '../helpers/moveSetup.ts';
import { DAILY_LIMIT_SENTENCES, NO_DEADLINE_TEXT, waitingText } from '../helpers/noDeadlineText.ts';

afterEach(() => cleanup());
const HASH = `0x${'ab'.repeat(32)}`;

describe('configuration', () => {
  test('testnet sends with timeout 0, from config', () => {
    expect(SEPOLIA.timeoutSeconds).toBe(0); expect(TESTNET.bridge!.timeoutSeconds).toBe(0);
    expect(validateConfig(TESTNET)).toEqual([]);
  });
  test('Sepolia has no daily payout cap on its Ethereum contracts yet, so the flag is off there (issue 159)', () => {
    expect(SEPOLIA.hasDailyPayoutCap).toBe(false); expect(TESTNET.bridge!.hasDailyPayoutCap).toBe(false);
  });
  test('the launch timeout is zero while the mainnet route remains disabled', () => {
    const at = (timeoutSeconds: number, isTestnet = true) => validateConfig({ ...TESTNET, isTestnet, bridge: { ...TESTNET.bridge!, timeoutSeconds } }).join(';');
    expect(at(0, false)).not.toMatch(/timeoutSeconds/);
    expect(at(0, false)).toContain('only Sepolia testnet routes are configured');
    expect(at(3600, false)).toContain('bridge.timeoutSeconds must be 0');
    expect(at(86400, false)).toContain('bridge.timeoutSeconds must be 0');
    expect(at(-1)).toMatch(/timeoutSeconds out of range/); expect(at(1)).toMatch(/timeoutSeconds out of range/);
    expect(at(3600)).not.toMatch(/timeoutSeconds/); expect(at(86400)).not.toMatch(/timeoutSeconds/);
  });
  test('the Ethereum send call encodes timeout 0; a negative or fractional timeout is refused', () => {
    const p = { dest: '0x01', to: `0x${'11'.repeat(32)}`, amount: 5n, timeout: 0, relayerFee: 0n };
    const words = sendCall('send', p).slice(10).match(/.{64}/g)!;
    // head (offset), then the tuple: dest offset, to offset, amount, timeout, relayerFee, data offset.
    expect(BigInt(`0x${words[3]}`)).toBe(5n); expect(BigInt(`0x${words[4]}`)).toBe(0n);
    expect(() => sendCall('send', { ...p, timeout: -1 })).toThrow('timeout');
    expect(() => sendCall('send', { ...p, timeout: 1.5 })).toThrow('timeout');
    expect(sendCall('send', { ...p, timeout: 3600 })).not.toBe(sendCall('send', p));
  });
});

describe('the move', () => {
  test('a Polkadex to Ethereum move and the one-approval sell put timeout 0 into the call', async () => {
    const f = moveSetup(); f.c.setForm({ direction: 'out' }); await f.c.review();
    expect(f.c.getSnapshot().review).toMatchObject({ timeoutSeconds: 0, plan: { timeout: 0 } }); f.c.stop();
    const g = moveSetup({ sell: true }); await g.c.review();
    expect(g.c.getSnapshot().review).toMatchObject({ timeoutSeconds: 0, plan: { timeout: 0 } }); g.c.stop();
  });
  test('with no deadline a delivery never expires, however old', () => {
    // Each record keeps the window it was reviewed with (DECISIONS 142); a saved 0 is no timeout.
    const r = { state: 'delivery', created: 0 } as MoveRecord;
    expect(deliveryWindowElapsed({ ...r, timeoutSeconds: 0 }, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(deliveryWindowElapsed({ ...r, timeoutSeconds: 3600 }, 3_600_001)).toBe(true);
  });
});

describe('tracking and Help say it cannot expire and what to do', () => {
  const hash = (b: Uint8Array) => blake2AsU8a(b, 512), owner = encodeSs58(new Uint8Array(32).fill(7), hash);
  const progress = (now: number, record: Partial<MoveRecord> = {}, net = TESTNET) => {
    // The record was reviewed and sent with the network's window (saved per record, DECISIONS 142).
    const r = { id: 'late', form: { direction: 'out', asset: 'USDT' }, route: { contract: net.bridge!.tokens.USDT }, sender: owner, recipient: `0x${'11'.repeat(20)}`, created: 1, hash: HASH, state: 'delivery', commitment: HASH, timeoutSeconds: net.bridge!.timeoutSeconds, ...record } as unknown as MoveRecord;
    const snap = { account: owner, record: r, history: [r], unchecked: [] } as unknown as MoveSnapshot;
    const c = { subscribe: () => () => {}, getSnapshot: () => snap, recoverHash: vi.fn(), poll: vi.fn() } as unknown as MoveController;
    const svc = { net, hash, factories: { now: () => now } } as unknown as AppServicesValue;
    const router = createMemoryRouter([{ path: '/', element: <MoveProgress svc={svc} c={c} /> }, { path: '/help', element: <p>help page</p> }]);
    render(<RouterProvider router={router} />);
  };
  test('waiting for delivery, long after a day: no expired state, honest copy, Help and the support code', () => {
    progress(30 * 86_400_000);
    expect(screen.getByText(t('move.state.delivery'))).toBeTruthy();
    expect(screen.getByText(waitingText(supportCodeOf(HASH, 'late'), false))).toBeTruthy();
    expect(screen.getByRole('link', { name: t('help.q.noDeadline') }).getAttribute('href')).toBe('/help');
    expect(document.body.textContent).not.toMatch(/expired|delivery window/i);
    expect(screen.queryByRole('link', { name: t('help.q.expired') })).toBeNull();
  });
  test('without a reference yet, the support code comes from the record id', () => {
    progress(2, { hash: null });
    expect(screen.getByText(waitingText(supportCodeOf(undefined, 'late'), false))).toBeTruthy();
  });
  test('a transfer to Ethereum shows the daily limit sentences only where the Ethereum contracts have the daily payout cap (issue 159)', () => {
    const code = supportCodeOf(HASH, 'late');
    progress(30 * 86_400_000, {}, { ...TESTNET, bridge: { ...TESTNET.bridge!, hasDailyPayoutCap: true } });
    expect(screen.getByText(waitingText(code, true))).toBeTruthy();
    expect(document.body.textContent).toContain(DAILY_LIMIT_SENTENCES);
    cleanup();
    progress(30 * 86_400_000);
    expect(screen.getByText(waitingText(code, false))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/daily limit|00:00 UTC/);
  });
  test('a transfer from Ethereum never shows the daily limit sentences, even where the Ethereum contracts have the cap (issue 159)', () => {
    // Only transfers to Ethereum share the daily limit, so a transfer from Ethereum gets the text without it on every network.
    // The record is one an Ethereum wallet sent to this account, with its Ethereum transaction, as a real one is saved.
    const evm = `0x${'11'.repeat(20)}`, evmTx = { from: evm, to: TESTNET.bridge!.tokens.USDT, data: '0x4800', value: '0x0' };
    const fromEthereum = { form: { direction: 'in', asset: 'USDT' }, sender: evm, recipient: owner, evmTx } as unknown as Partial<MoveRecord>;
    progress(30 * 86_400_000, fromEthereum, { ...TESTNET, bridge: { ...TESTNET.bridge!, hasDailyPayoutCap: true } });
    expect(screen.getByText(t('move.state.delivery'))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/daily limit|00:00 UTC/);
    expect(screen.getByText(waitingText(supportCodeOf(HASH, 'late'), false))).toBeTruthy();
  });
  describe.each([0, 86400])('with a saved window of %i seconds', (timeoutSeconds) => {
    test.each(['in', 'out'] as const)('the first-hour estimate follows the saved %s direction', (direction) => {
      const record = { timeoutSeconds, form: { direction, asset: 'USDT' as const, text: '1', recipient: owner } };
      const evm = `0x${'11'.repeat(20)}`;
      const endpoints = direction === 'in'
        ? { sender: evm, recipient: owner, evmTx: { from: evm, to: TESTNET.bridge!.tokens.USDT, data: '0x4800', value: '0x0' } }
        : { sender: owner, recipient: evm, evmTx: null };
      progress(1000, { ...record, ...endpoints });
      if (direction === 'out') {
        expect(screen.getByText('Funds often arrive in about 5 minutes. The app shows Received once the receiving network confirms the move. That can take longer.', { exact: false })).toBeTruthy();
        expect(document.body.textContent).not.toContain('20 minutes');
      } else {
        expect(screen.getByText(/around 20 minutes in all\. Ethereum needs most of that time to confirm\./i)).toBeTruthy();
        expect(document.body.textContent).not.toContain('5 minutes');
      }
      expect(document.body.textContent?.match(/tracking resumes when you return/gi)).toHaveLength(1);
      cleanup();
      progress(3600_002, { ...record, ...endpoints });
      // With no deadline the next paragraph already says what a delay means; two warnings disagreed about refunds (#98).
      expect(screen.queryAllByText(t('move.delayed'))).toHaveLength(timeoutSeconds === 0 ? 0 : 1);
      expect(document.body.textContent?.match(/do not send again/gi)).toHaveLength(1);
      expect(document.body.textContent).not.toMatch(/about 5 minutes|around 20 minutes/);
    });
  });
  test.each([
    [TESTNET.label, SEPOLIA.chainName],
    ['Configured network', 'Configured chain'],
  ])('both Help answers report the dated sample for %s and %s', (label, chainName) => {
    render(<HelpPage net={{ ...TESTNET, label, bridge: { ...SEPOLIA, chainName } }} />);
    for (const question of ['help.q.times', 'help.q.noDeadline'] as const) {
      const answer = screen.getByText(t(question)).closest('details')!.textContent!;
      expect(answer).toContain('On 19 Dec 2026 we tested 10 moves each way with tUSDT.');
      expect(answer).toContain(`From ${label} to ${chainName}, funds arrived in about 3 to 5 minutes.`);
      expect(answer).toContain(`From ${chainName} to ${label}, funds arrived in about 19 to 23 minutes.`);
      expect(answer).toContain(`That includes about 16 to 19 minutes for ${chainName} to confirm the send.`);
      expect(answer).toContain('Your move may take longer.');
      expect(answer).not.toMatch(/13 minutes|usually takes|delivery window/);
    }
    const advice = screen.getByText(t('help.q.noDeadline')).closest('details')!.textContent!;
    expect(advice).toMatch(/cannot expire.*not returned automatically.*Do not send again.*after a day.*support code.*contact support/);
  });
  test.each([
    { ...TESTNET, isTestnet: false },
    { ...TESTNET, bridge: { ...SEPOLIA, chainId: 1, chainName: 'Ethereum' } },
    { ...TESTNET, bridge: { ...SEPOLIA, timeoutSeconds: 3600 } },
    { ...TESTNET, bridge: null },
  ])('Help excludes testnet observations outside the measured route and timeout policy %#', net => {
    render(<HelpPage net={net} />);
    expect(document.body.textContent).not.toMatch(/19 Dec 2026|19 to 23 minutes|16 to 19 minutes/);
    if (net.bridge?.timeoutSeconds === 0) {
      const answer = screen.getByText(t('help.q.noDeadline')).closest('details')!.textContent!;
      expect(answer).toContain(`Polkadex to ${net.bridge.chainName} usually takes about 5 minutes`);
      expect(answer).toContain(`${net.bridge.chainName} to Polkadex usually takes around 20 minutes`);
    }
  });
  test('the copy says it cannot expire, is not returned automatically, and what to do', () => {
    const text = t('move.noDeadline', { code: '0x12345678' });
    expect(text).toMatch(/cannot expire/); expect(text).toMatch(/not returned automatically/); expect(text).toMatch(/Do not send again/);
    expect(text).toMatch(/Help/); expect(text).toMatch(/support code 0x12345678/);
  });
  test("the text is the CEO's, word for word, and the one without the daily limit drops only those two sentences (issue 159)", () => {
    expect(COPY['move.noDeadline']).toBe(NO_DEADLINE_TEXT);
    expect(COPY['move.noDeadlineNoDailyLimit']).toBe(waitingText('{code}', false));
    expect(COPY['move.noDeadline'].split(DAILY_LIMIT_SENTENCES)).toHaveLength(2);
  });
  test('Help answers "a transfer has not arrived" instead of "expired", and the times answer names no window', () => {
    render(<HelpPage net={TESTNET} />);
    const answer = (q: string) => screen.getByText(q).closest('details')!.querySelector('p')!.textContent!;
    expect(screen.queryByText(t('help.q.expired'))).toBeNull();
    expect(answer(t('help.q.noDeadline'))).toBe(t('help.noDeadline', { chain: TESTNET.bridge!.chainName }));
    expect(t('help.noDeadline')).toMatch(/cannot expire/); expect(t('help.noDeadline')).toMatch(/support/);
    expect(answer(t('help.q.times'))).toBe(t('help.timesNoDeadline'));
    expect(document.body.textContent).not.toMatch(/delivery window|\{/);
  });
});
