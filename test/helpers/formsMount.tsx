// Mounts the real routes with the fake session and a polkadot.js extension, optionally connecting it.
import { vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { appRoutes } from '../../src/App.tsx';
import { UNKEYED_TESTNET as TESTNET } from './unkeyedTestnet.ts';
import { COPY, t } from '../../src/copy/en.ts';
import { encodeSs58 } from '../../src/core/encoding/ss58.ts';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from './fakeSession.ts';

const hash = (d: Uint8Array) => blake2AsU8a(d, 512);
const ALICE42 = encodeSs58(Uint8Array.from({ length: 32 }, () => 7), hash, 42);
export async function startForm(path: string, o: { held?: bigint; connect?: boolean; prepare?: (f: ReturnType<typeof fakeSession>) => void } = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const f = fakeSession({ held: o.held ?? 0n }), timers = manualTimers(); o.prepare?.(f);
  const win = { injectedWeb3: { 'polkadot-js': { enable: async () => ({ signer: { tag: 'x' }, accounts: { get: async () => [{ address: ALICE42, name: 'Alice' }] } }) } } };
  let n = 0;
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => hash, win, storage: memoryStorage(),
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => 1_000, mono: () => 1_000, random: () => 0.5, randomId: () => `${(++n).toString(16).padStart(8, '0')}beef` };
  const router = createMemoryRouter(appRoutes({ net: TESTNET, build: { version: '0.3.0', commit: 'abc1234', network: 'polkadex-testnet' }, pathGateway: false, configOk: true, factories }), { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  await act(async () => { await flush(); }); await act(async () => { f.emitHead(10); await flush(); });
  if (o.connect !== false) {
    await user.click(await within(screen.getByRole('banner')).findByRole('button', { name: COPY['wallet.connectWallet'] }));
    await user.click(await screen.findByRole('button', { name: t('wallet.connectWith', { name: 'polkadot.js' }) }));
    await act(async () => { await flush(); });
  }
  // The loading placeholder already has a Pool heading. Wait for the form itself.
  if (path === '/pool') await screen.findByRole('radiogroup', { name: COPY['pool.tabs'] });
  return { user, timers, f };
}
